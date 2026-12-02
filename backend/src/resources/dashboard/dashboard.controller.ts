import { Controller, Get } from "@nestjs/common";
import type { AuthUser } from "../../auth/auth-user";
import { Authorize, CurrentUser } from "../../auth/auth.decorators";
import { DashboardService } from "./dashboard.service";

@Controller("dashboard")
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get("summary")
  @Authorize("dashboard", "read")
  summary(@CurrentUser() user: AuthUser) {
    return this.dashboard.summary(user);
  }
}
