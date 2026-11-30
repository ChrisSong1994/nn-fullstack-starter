/**
 * 认证 + RBAC 的端到端测试。
 *
 * 跑的是真实的 AppModule、真实的 Postgres / Redis —— 没有 mock，因为这里要
 * 验证的正是「better-auth ↔ 守卫 ↔ 权限表」这条链路真的连得上。
 *
 * 依赖：
 *  - server/.env 里配好 DATABASE_*（库会被写入，测试数据自己建、自己清）
 *  - Redis 可用（不可用时权限缓存会降级为直查数据库，测试仍能通过）
 *
 * 运行：pnpm --filter @nnfs/server test:e2e
 */
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApp } from '../src/bootstrap.js';
import { PrismaService } from '../src/infra/prisma/prisma.service.js';
import { RbacService } from '../src/rbac/rbac.service.js';
import { setUserRolesInDb } from '../src/rbac/catalog-sync.js';
import { API_PREFIX } from '../src/common/constants.js';

/** better-auth 会校验 Origin，写请求必须带上白名单里的前端地址。 */
const WEB_ORIGIN = 'http://localhost:5055';
const PASSWORD = 'Passw0rd123';
const ROLE_NAME = 'e2e_temp_role';

const api = (path: string) => `/${API_PREFIX}${path}`;

interface MeResponse {
  user: { id: string; email: string; role: string };
  roles: string[];
  permissions: string[];
}

describe('认证与 RBAC (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let rbac: RbacService;

  /** 管理员（被提升为 super_admin）的登录态。 */
  let admin: ReturnType<typeof request.agent>;
  /** 普通用户 B 的登录态。 */
  let member: ReturnType<typeof request.agent>;

  const stamp = Date.now();
  const adminEmail = `e2e-admin-${stamp}@example.com`;
  const memberEmail = `e2e-member-${stamp}@example.com`;
  let adminId = '';
  let memberId = '';

  beforeAll(async () => {
    const created = await createApp();
    app = created.app;
    await app.init();

    prisma = app.get(PrismaService);
    rbac = app.get(RbacService);

    // 缓存里可能残留上一次运行的数据，先清干净。
    await rbac.invalidateAllUsers();

    admin = request.agent(app.getHttpServer());
    member = request.agent(app.getHttpServer());

    const signUp = async (agent: ReturnType<typeof request.agent>, email: string, name: string) => {
      const response = await agent
        .post(api('/auth/sign-up/email'))
        .set('Origin', WEB_ORIGIN)
        .send({ email, password: PASSWORD, name })
        .expect(200);
      return response.body.user.id as string;
    };

    adminId = await signUp(admin, adminEmail, 'E2E Admin');
    memberId = await signUp(member, memberEmail, 'E2E Member');

    // 直接写库把 A 提成 super_admin（等价于后台「分配角色」，但不用绕开权限检查的前提）。
    await setUserRolesInDb(prisma, adminId, ['super_admin']);
    await rbac.invalidateUser(adminId);
  }, 60_000);

  afterAll(async () => {
    // 测试数据自己清：先删用户（级联带走会话/账号/角色绑定），再删临时角色。
    if (adminId || memberId) {
      await prisma.user.deleteMany({
        where: { id: { in: [adminId, memberId].filter(Boolean) } },
      });
    }
    await prisma.role.deleteMany({ where: { name: ROLE_NAME } });
    await rbac.invalidateAllUsers();
    await app?.close();
  }, 60_000);

  it('健康检查是公开接口', async () => {
    const response = await request(app.getHttpServer()).get(api('/health')).expect(200);
    expect(response.body.status).toBe('ok');
  });

  it('未登录访问 /me 返回 401', async () => {
    const response = await request(app.getHttpServer()).get(api('/me')).expect(401);
    expect(response.body).toMatchObject({ success: false, code: 'UNAUTHORIZED' });
  });

  it('注册后立刻是登录态，且默认角色为 user', async () => {
    const response = await member.get(api('/me')).expect(200);
    const body = response.body as MeResponse;
    expect(body.user.email).toBe(memberEmail);
    expect(body.roles).toEqual(['user']);
    expect(body.permissions).toEqual([]);
  });

  it('普通用户访问后台接口返回 403，并说明缺哪个权限', async () => {
    const response = await member.get(api('/admin/users')).expect(403);
    expect(response.body).toMatchObject({ success: false, code: 'FORBIDDEN' });
    expect(String(response.body.message)).toContain('user:read');
  });

  it('提升为 super_admin 后可以访问后台接口', async () => {
    const response = await admin
      .get(api('/admin/users'))
      .query({ page: 1, pageSize: 10 })
      .expect(200);
    expect(response.body.total).toBeGreaterThan(0);
    const emails = (response.body.items as { email: string }[]).map((item) => item.email);
    expect(emails).toContain(adminEmail);
  });

  it('权限目录按分组返回全部权限点', async () => {
    const response = await admin.get(api('/admin/permissions')).expect(200);
    const groups = response.body as { group: string; permissions: { code: string }[] }[];
    expect(groups.length).toBeGreaterThan(0);
    const codes = groups.flatMap((group) => group.permissions.map((item) => item.code));
    expect(codes).toContain('user:read');
    expect(codes).toContain('role:assign');
  });

  it('角色可以新建、生效、解除绑定后删除', async () => {
    // 1. 新建一个只有 user:read 的角色
    const created = await admin
      .post(api('/admin/roles'))
      .set('Origin', WEB_ORIGIN)
      .send({ name: ROLE_NAME, displayName: '临时角色', permissions: ['user:read'] })
      .expect(201);
    expect(created.body).toMatchObject({ name: ROLE_NAME, permissions: ['user:read'] });

    // 2. 绑给普通用户 B —— 立刻生效（缓存要被显式失效）
    await admin
      .patch(api(`/admin/users/${memberId}/roles`))
      .set('Origin', WEB_ORIGIN)
      .send({ roles: [ROLE_NAME] })
      .expect(200);

    const afterAssign = await member.get(api('/me')).expect(200);
    expect(afterAssign.body).toMatchObject({ roles: [ROLE_NAME], permissions: ['user:read'] });

    // 3. 有了 user:read，能读列表；但没有 user:delete，删不掉人
    await member.get(api('/admin/users')).expect(200);
    await member.delete(api(`/admin/users/${adminId}`)).set('Origin', WEB_ORIGIN).expect(403);

    // 4. 角色还有人绑着时不允许删除
    const blocked = await admin.delete(api(`/admin/roles/${ROLE_NAME}`)).expect(400);
    expect(String(blocked.body.message)).toContain('角色');

    // 5. 解绑 → 角色回落默认 → 权限清空
    await admin
      .patch(api(`/admin/users/${memberId}/roles`))
      .set('Origin', WEB_ORIGIN)
      .send({ roles: ['user'] })
      .expect(200);
    const afterUnbind = await member.get(api('/me')).expect(200);
    expect(afterUnbind.body).toMatchObject({ roles: ['user'], permissions: [] });

    // 6. 现在可以删了（删除接口返回 204 No Content）
    await admin.delete(api(`/admin/roles/${ROLE_NAME}`)).set('Origin', WEB_ORIGIN).expect(204);
  }, 30_000);

  it('参数非法时返回统一的校验错误结构', async () => {
    const response = await admin
      .post(api('/admin/roles'))
      .set('Origin', WEB_ORIGIN)
      .send({ name: 'B', displayName: '', permissions: ['not:a:permission'] })
      .expect(400);
    expect(response.body.success).toBe(false);
    expect(response.body.code).toBe('VALIDATION_ERROR');
    expect(response.body.errors).toBeTypeOf('object');
  });

  it('退出登录后 /me 重新变回 401', async () => {
    await member.post(api('/auth/sign-out')).set('Origin', WEB_ORIGIN).send({}).expect(200);
    await member.get(api('/me')).expect(401);
  });
});
