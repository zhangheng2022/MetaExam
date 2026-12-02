import { auditContext } from '../audit-context';
import {
  Module,
  Controller,
  Get,
  Post,
  Put,
  Param,
  Query,
  Body,
  Req,
  Res,
  HttpCode,
} from '@nestjs/common';
import { CurrentUser as SignedInUser } from '@nestjs/authentication';
import { ExamAccessModule, ExamAccessPolicy } from '../exams/exam-access.module';
import { Can } from '@nestjs/authorization';
import type { FastifyRequest, FastifyReply } from 'fastify';
import type { CurrentUser } from '@metaexam/contracts';
import { GradingService } from './grading.service';
@Controller('/api/v1/grading/exams')
@Can(ExamAccessPolicy, 'manage')
class GradingController {
  constructor(private readonly service: GradingService) {}
  @Get(':id') overview(@SignedInUser() u: CurrentUser, @Param('id') id: string) {
    return this.service.overview(u.id, id);
  }
  @Get(':id/attempts/:attempt/next-pending') nextPending(
    @SignedInUser() u: CurrentUser,
    @Param('id') id: string,
    @Param('attempt') attempt: string,
    @Query() q: unknown,
  ) {
    return this.service.nextPending(u.id, id, attempt, q);
  }
  @Get(':id/candidates') candidates(
    @SignedInUser() u: CurrentUser,
    @Param('id') id: string,
    @Query() q: unknown,
  ) {
    return this.service.candidates(u.id, id, q);
  }
  @Get(':id/attempts/:attempt/questions/:position') detail(
    @SignedInUser() u: CurrentUser,
    @Param('id') id: string,
    @Param('attempt') attempt: string,
    @Param('position') position: string,
  ) {
    return this.service.detail(u.id, id, attempt, position);
  }
  @Put(':id/attempts/:attempt/questions/:position') save(
    @SignedInUser() u: CurrentUser,
    @Param('id') id: string,
    @Param('attempt') attempt: string,
    @Param('position') position: string,
    @Body() body: unknown,
    @Req() r: FastifyRequest,
  ) {
    return this.service.save(u.id, id, attempt, position, body, auditContext(r));
  }
  @Post(':id/publish') @HttpCode(200) publish(
    @SignedInUser() u: CurrentUser,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() r: FastifyRequest,
  ) {
    return this.service.publish(u.id, id, body, auditContext(r));
  }
  @Get(':id/attempts/:attempt/images/:file') async image(
    @SignedInUser() u: CurrentUser,
    @Param('id') id: string,
    @Param('attempt') attempt: string,
    @Param('file') file: string,
    @Res() reply: FastifyReply,
  ) {
    return reply
      .type('image/png')
      .header('Cache-Control', 'no-store')
      .send(await this.service.image(u.id, id, attempt, file));
  }
}
@Controller('/api/v1/my-exams')
@Can(ExamAccessPolicy, 'self')
class ResultsController {
  constructor(private readonly service: GradingService) {}
  @Get(':id/result') result(@SignedInUser() u: CurrentUser, @Param('id') id: string) {
    return this.service.result(u.id, id);
  }
}
@Module({
  imports: [ExamAccessModule],
  controllers: [GradingController, ResultsController],
  providers: [GradingService],
})
export class GradingModule {}
