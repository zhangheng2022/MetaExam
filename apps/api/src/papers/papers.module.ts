import { auditContext } from '../audit-context';
import { AuditModule } from '../auth/audit.module';
import {
  Module,
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Query,
  Req,
  HttpCode,
} from '@nestjs/common';
import { CurrentUser as SignedInUser } from '@nestjs/authentication';
import { Can, Policy } from '@nestjs/authorization';
import type { FastifyRequest } from 'fastify';
import type { CurrentUser } from '@metaexam/contracts';
import { PapersService } from './papers.service';
@Policy()
class PapersPolicy {
  use(user: CurrentUser | null) {
    return (
      !!user &&
      !user.mustChangePassword &&
      user.roles.some((r) => r === 'admin' || r === 'teacher') &&
      user.permissions.includes('papers.use')
    );
  }
}
@Controller('/api/v1/papers')
@Can(PapersPolicy, 'use')
class PapersController {
  constructor(private readonly service: PapersService) {}
  @Post(':id/lifecycle') @HttpCode(204) lifecycle(
    @SignedInUser() u: CurrentUser,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() r: FastifyRequest,
  ) {
    return this.service.lifecycle(u.id, id, body, auditContext(r));
  }
  @Get() list(@SignedInUser() u: CurrentUser, @Query() q: unknown) {
    return this.service.list(u.id, q);
  }
  @Post() create(@SignedInUser() u: CurrentUser, @Body() b: unknown, @Req() r: FastifyRequest) {
    return this.service.create(u.id, b, auditContext(r));
  }
  @Get(':id') detail(@SignedInUser() u: CurrentUser, @Param('id') id: string) {
    return this.service.detail(u.id, id);
  }
  @Patch(':id') save(
    @SignedInUser() u: CurrentUser,
    @Param('id') id: string,
    @Body() b: unknown,
    @Req() r: FastifyRequest,
  ) {
    return this.service.save(u.id, id, b, auditContext(r));
  }
  @Get(':id/candidates/:version') previewCandidate(
    @SignedInUser() u: CurrentUser,
    @Param('id') id: string,
    @Param('version') version: string,
  ) {
    return this.service.previewCandidate(u.id, id, version);
  }
  @Get(':id/candidates') candidates(
    @SignedInUser() u: CurrentUser,
    @Param('id') id: string,
    @Query() q: unknown,
  ) {
    return this.service.candidates(u.id, id, q);
  }
  @Post(':id/draw') @HttpCode(200) draw(
    @SignedInUser() u: CurrentUser,
    @Param('id') id: string,
    @Body() b: unknown,
    @Req() r: FastifyRequest,
  ) {
    return this.service.draw(u.id, id, b, auditContext(r));
  }
  @Post(':id/freeze') @HttpCode(200) freeze(
    @SignedInUser() u: CurrentUser,
    @Param('id') id: string,
    @Body() b: unknown,
    @Req() r: FastifyRequest,
  ) {
    return this.service.freeze(u.id, id, b, auditContext(r));
  }
  @Post(':id/copy') copy(
    @SignedInUser() u: CurrentUser,
    @Param('id') id: string,
    @Body() b: unknown,
    @Req() r: FastifyRequest,
  ) {
    return this.service.copy(u.id, id, b, auditContext(r));
  }
}
@Module({
  imports: [AuditModule],
  controllers: [PapersController],
  providers: [PapersService, PapersPolicy],
})
export class PapersModule {}
