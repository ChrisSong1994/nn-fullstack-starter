import { Module } from '@nestjs/common';

import { MailModule } from '../infra/mail/mail.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { AuthService } from './auth.service.js';

@Module({
  imports: [RbacModule, MailModule],
  providers: [AuthService],
  exports: [AuthService],
})
export class AuthModule {}
