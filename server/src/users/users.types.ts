/**
 * 用户接口的返回类型。
 *
 * 定义放在 `@nnfs/shared` 里（前后端共用），这里只做转出，
 * 让 `users.service.ts`、控制器和前端表格用的确实是同一份类型。
 */
export type { UserDetail, UserListItem, UserPage } from '@nnfs/shared';
