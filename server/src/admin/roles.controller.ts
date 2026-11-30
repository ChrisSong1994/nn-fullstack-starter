/**
 * 后台 · 角色与权限点管理。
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
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@nnfs/shared';

import { RequirePermissions } from '../common/decorators/index.js';
import { CreateRoleDto, UpdateRoleDto } from '../rbac/dto/role.dto.js';
import { RolesService, type PermissionGroup, type RoleListItem } from './roles.service.js';

@ApiTags('后台 · 角色')
@Controller('admin/roles')
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.ROLE_READ)
  @ApiOperation({ summary: '角色列表（含权限点与绑定人数）' })
  list(): Promise<RoleListItem[]> {
    return this.roles.list();
  }

  @Post()
  @RequirePermissions(PERMISSIONS.ROLE_CREATE)
  @ApiOperation({ summary: '新建角色' })
  create(@Body() dto: CreateRoleDto): Promise<RoleListItem> {
    return this.roles.create(dto);
  }

  @Patch(':name')
  @RequirePermissions(PERMISSIONS.ROLE_UPDATE)
  @ApiOperation({ summary: '修改角色名称说明与权限点' })
  update(@Param('name') name: string, @Body() dto: UpdateRoleDto): Promise<RoleListItem> {
    return this.roles.update(name, dto);
  }

  @Delete(':name')
  @RequirePermissions(PERMISSIONS.ROLE_DELETE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: '删除角色（系统预置角色与仍有用户的角色不可删）' })
  remove(@Param('name') name: string): Promise<void> {
    return this.roles.remove(name);
  }
}

@ApiTags('后台 · 权限')
@Controller('admin/permissions')
export class PermissionsController {
  constructor(private readonly roles: RolesService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.PERMISSION_READ)
  @ApiOperation({ summary: '权限点目录（按分组）' })
  list(): Promise<PermissionGroup[]> {
    return this.roles.permissionGroups();
  }
}
