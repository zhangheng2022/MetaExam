import { Injectable } from '@nestjs/common';
import {
  ManagementRepository,
  IdentityError,
  workspaceSummary,
  type AuditContext,
} from '@metaexam/db';
import {
  assignmentSchema,
  assignmentReplaceSchema,
  lifecycleActionSchema,
  auditQuerySchema,
  idSchema,
  listSchema,
  memberSchema,
  organizationEditSchema,
  organizationSchema,
  resetPasswordSchema,
  userCreateSchema,
  userEditSchema,
} from '@metaexam/contracts';
import { Runtime } from '../database/database.module';
import { PasswordService } from '../auth/password.service';
import { AuditService } from '../auth/audit.module';
import { parseRequest } from '../parse-request';
export function kindOf(value: string): 'classes' | 'courses' {
  if (value !== 'classes' && value !== 'courses') throw new IdentityError('NOT_FOUND', 404);
  return value;
}
@Injectable()
export class ManagementService {
  workspace(actor: string) {
    return workspaceSummary(this.runtime.db, actor);
  }
  readonly repository: ManagementRepository;
  constructor(
    private readonly runtime: Runtime,
    private readonly passwords: PasswordService,
    private readonly audit: AuditService,
  ) {
    this.repository = new ManagementRepository(runtime.db);
  }
  removeOrganization(kind: string, id: string, body: unknown, actor: string, ctx: AuditContext) {
    return this.audit.onFailure('organization.delete', actor, ctx, () => {
      const input = parseRequest(lifecycleActionSchema, body);
      if (input.action !== 'delete') throw new IdentityError('INVALID_REQUEST', 400);
      return this.repository.removeOrganization(
        kindOf(kind),
        parseRequest(idSchema, id),
        input.revision,
        actor,
        ctx,
      );
    });
  }
  replaceAssignment(body: unknown, actor: string, ctx: AuditContext) {
    return this.audit.onFailure('assignment.update', actor, ctx, () => {
      const input = parseRequest(assignmentReplaceSchema, body);
      return this.repository.replaceAssignment(input.before, input.after, actor, ctx);
    });
  }
  users(query: unknown) {
    return this.repository.users(parseRequest(listSchema, query));
  }
  createUser(body: unknown, actor: string, context: AuditContext) {
    return this.audit.onFailure('user.create', actor, context, async () => {
      const input = parseRequest(userCreateSchema, body);
      return this.repository.createUser(
        input,
        await this.passwords.hash(input.password),
        actor,
        context,
      );
    });
  }
  editUser(id: string, body: unknown, actor: string, context: AuditContext) {
    return this.audit.onFailure('user.update', actor, context, () =>
      this.repository.editUser(
        parseRequest(idSchema, id),
        parseRequest(userEditSchema, body),
        actor,
        context,
      ),
    );
  }
  resetPassword(id: string, body: unknown, actor: string, context: AuditContext) {
    return this.audit.onFailure('user.password.reset', actor, context, async () => {
      const input = parseRequest(resetPasswordSchema, body);
      return this.repository.resetPassword(
        parseRequest(idSchema, id),
        await this.passwords.hash(input.password),
        input.revision,
        actor,
        context,
      );
    });
  }
  organizations(kind: string, query: unknown) {
    return this.repository.organizations(kindOf(kind), parseRequest(listSchema, query));
  }
  organization(kind: string, id: string) {
    return this.repository.organization(kindOf(kind), parseRequest(idSchema, id));
  }
  createOrganization(kind: string, body: unknown, actor: string, context: AuditContext) {
    return this.audit.onFailure(`${kindOf(kind)}.create`, actor, context, () =>
      this.repository.createOrganization(
        kindOf(kind),
        parseRequest(organizationSchema, body),
        actor,
        context,
      ),
    );
  }
  editOrganization(kind: string, id: string, body: unknown, actor: string, context: AuditContext) {
    return this.audit.onFailure(`${kindOf(kind)}.update`, actor, context, () =>
      this.repository.editOrganization(
        kindOf(kind),
        parseRequest(idSchema, id),
        parseRequest(organizationEditSchema, body),
        actor,
        context,
      ),
    );
  }
  async members(id: string, query: unknown) {
    await this.repository.organization('classes', parseRequest(idSchema, id));
    return this.repository.users(parseRequest(listSchema, query), id);
  }
  member(id: string, body: unknown, remove: boolean, actor: string, context: AuditContext) {
    return this.audit.onFailure(remove ? 'member.remove' : 'member.add', actor, context, () =>
      this.repository.member(
        parseRequest(idSchema, id),
        parseRequest(memberSchema, body).studentId,
        remove,
        actor,
        context,
      ),
    );
  }
  assignments(query: unknown) {
    return this.repository.assignments(parseRequest(listSchema, query));
  }
  assignment(body: unknown, remove: boolean, actor: string, context: AuditContext) {
    return this.audit.onFailure(
      remove ? 'assignment.remove' : 'assignment.add',
      actor,
      context,
      () =>
        this.repository.assignment(parseRequest(assignmentSchema, body), remove, actor, context),
    );
  }
  audits(query: unknown) {
    return this.repository.audits(parseRequest(auditQuerySchema, query));
  }
  mine(id: string) {
    return this.repository.mine(id);
  }
}
