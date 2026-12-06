import { Body, Controller, Delete, Get, Ip, Param, Patch, Post } from "@nestjs/common";
import type { AuthUser } from "../../auth/auth-user";
import { Authorize, CurrentUser } from "../../auth/auth.decorators";
import { ParseRecordIdPipe } from "../../common/pipes/validation.pipes";
import { CreatePortalSprayDto, UpdatePortalSprayDto } from "./spray.dto";
import { SprayService } from "./spray.service";

/** `/api/portal/spray`: nhật ký phun thuốc của hộ. */
@Controller("portal/spray")
export class SprayController {
  constructor(private readonly service: SprayService) {}

  @Get()
  @Authorize("portal", "read")
  list(@CurrentUser() user: AuthUser) {
    return this.service.list(user);
  }

  @Post()
  @Authorize("portal", "create")
  create(@Body() dto: CreatePortalSprayDto, @CurrentUser() user: AuthUser, @Ip() ip: string) {
    return this.service.create(dto, user, { ip });
  }

  @Patch(":id")
  @Authorize("portal", "update")
  update(
    @Param("id", ParseRecordIdPipe) id: number,
    @Body() dto: UpdatePortalSprayDto,
    @CurrentUser() user: AuthUser,
    @Ip() ip: string,
  ) {
    return this.service.update(id, dto, user, { ip });
  }

  @Delete(":id")
  @Authorize("portal", "create")
  remove(@Param("id", ParseRecordIdPipe) id: number, @CurrentUser() user: AuthUser, @Ip() ip: string) {
    return this.service.remove(id, user, { ip });
  }
}
