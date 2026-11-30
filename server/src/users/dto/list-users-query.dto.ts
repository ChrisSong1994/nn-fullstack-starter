import { createZodDto } from 'nestjs-zod';
import { listUsersQuerySchema } from '@nnfs/shared';

/** 后台用户列表的查询参数（分页 / 关键词 / 角色 / 状态）。 */
export class ListUsersQueryDto extends createZodDto(listUsersQuerySchema) {}
