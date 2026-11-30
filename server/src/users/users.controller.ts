/**
 * 用户接口。
 *
 * `/api/me` 是登录后前端第一个要打的接口（拿角色与权限点）；
 * 其余挂在 `/api/admin/users` 下，按权限点控制。
 */
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS, type CurrentUserProfile } from '@nnfs/shared';

import { CurrentUser, RequirePermissions, type RequestUser } from '../common/decorators/index.js';
import { AssignRolesDto } from './dto/assign-roles.dto.js';
import { ListUsersQueryDto } from './dto/list-users-query.dto.js';
import { UpdateUserDto } from './dto/update-user.dto.js';
import { UsersService } from './users.service.js';
import type { UserDetail, UserListItem, UserPage } from './users.types.js';

@ApiTags('用户')
@Controller('me')
export class MeController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @ApiOperation({ summary: '当前登录用户（含展开后的角色与权限点）' })
  me(@CurrentUser() user: RequestUser): Promise<CurrentUserProfile> {
    return this.users.getProfile(user.id);
  }
}

@ApiTags('后台 · 用户')
@Controller('admin/users')
export class AdminUsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.USER_READ)
  @ApiOperation({ summary: '用户列表（分页 / 关键词 / 角色 / 状态）' })
  list(@Query() query: ListUsersQueryDto): Promise<UserPage> {
    return this.users.list(query);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.USER_READ)
  @ApiOperation({ summary: '用户详情（含其权限点）' })
  detail(@Param('id') id: string): Promise<UserDetail> {
    return this.users.detail(id);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.USER_UPDATE)
  @ApiOperation({ summary: '修改用户资料 / 封禁（封禁会踢掉其全部会话）' })
  update(
    @CurrentUser() operator: RequestUser,
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
  ): Promise<UserListItem> {
    return this.users.update(operator.id, id, dto);
  }

  @Delete(':id')
  @RequirePermissions(PERMISSIONS.USER_DELETE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: '删除用户（级联删除其会话与角色绑定）' })
  remove(@CurrentUser() operator: RequestUser, @Param('id') id: string): Promise<void> {
    return this.users.remove(operator.id, id);
  }

  @Patch(':id/roles')
  @RequirePermissions(PERMISSIONS.ROLE_ASSIGN)
  @ApiOperation({ summary: '覆盖式设置用户角色' })
  assignRoles(
    @Param('id') id: string,
    @Body() dto: AssignRolesDto,
  ): Promise<UserListItem> {
    return this.users.assignRoles(id, dto.roles);
  }
}
