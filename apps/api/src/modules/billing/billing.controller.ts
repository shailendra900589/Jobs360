import { Body, Controller, Get, Headers, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { BillingService } from './billing.service';
import { AuthGuard, AuthUser, CurrentUser } from '../../common/auth.guard';

@ApiTags('Billing, Plans, Credits & Webhooks')
@Controller()
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('plans')
  listPlans() {
    return this.billing.listPlans();
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Post('organizations/:orgId/orders')
  createOrder(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Body() body: any,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.billing.createOrder(user, orgId, body, idempotencyKey);
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Post('organizations/:orgId/orders/:orderId/demo-capture')
  demoCapture(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('orderId') orderId: string,
  ) {
    return this.billing.demoCaptureOrder(user, orgId, orderId);
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Get('organizations/:orgId/invoices')
  async listInvoices(@CurrentUser() user: AuthUser, @Param('orgId') orgId: string) {
    const summary = await this.billing.getBillingSummary(user, orgId);
    return { items: summary.invoices };
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Get('organizations/:orgId/billing-summary')
  getBillingSummary(@CurrentUser() user: AuthUser, @Param('orgId') orgId: string) {
    return this.billing.getBillingSummary(user, orgId);
  }

  @Post('webhooks/payment/:provider')
  handlePaymentWebhook(
    @Param('provider') provider: string,
    @Headers('x-webhook-signature') signature: string | undefined,
    @Body() body: any,
  ) {
    return this.billing.handlePaymentWebhook(provider, signature, body);
  }
}
