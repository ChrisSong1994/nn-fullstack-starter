import { createZodDto } from 'nestjs-zod';
import { createRoleSchema, updateRoleSchema } from '@nnfs/shared';

/** 新建角色。 */
export class CreateRoleDto extends createZodDto(createRoleSchema) {}

/** 修改角色（名称不可改，避免 User.role 里的镜像字符串对不上）。 */
export class UpdateRoleDto extends createZodDto(updateRoleSchema) {}
