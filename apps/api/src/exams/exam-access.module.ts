import { Module } from '@nestjs/common';
import { Policy } from '@nestjs/authorization';
import type { CurrentUser } from '@metaexam/contracts';

@Policy()
export class ExamAccessPolicy {
  manage(user: CurrentUser | null) {
    return (
      !!user &&
      !user.mustChangePassword &&
      user.roles.some((r) => r === 'admin' || r === 'teacher') &&
      user.permissions.includes('exams.manage')
    );
  }
  self(user: CurrentUser | null) {
    return (
      !!user &&
      !user.mustChangePassword &&
      user.roles.includes('student') &&
      user.permissions.includes('exams.self')
    );
  }
}

@Module({ providers: [ExamAccessPolicy], exports: [ExamAccessPolicy] })
export class ExamAccessModule {}
