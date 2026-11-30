import { createZodDto } from 'nestjs-zod';
import { updateUserSchema } from '@nnfs/shared';

/** 后台修改用户资料 / 封禁。 */
export class UpdateUserDto extends createZodDto(updateUserSchema) {}
