import { createZodDto } from 'nestjs-zod';
import { assignRolesSchema } from '@nnfs/shared';

/** 给用户分配角色（覆盖式）。 */
export class AssignRolesDto extends createZodDto(assignRolesSchema) {}
