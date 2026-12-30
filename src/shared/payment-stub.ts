import type { PlanId } from './plans.js';

export type PaymentGatewayProvider = 'none' | 'zarinpal' | 'idpay' | 'zibal' | 'stripe' | 'manual_card';

export type CheckoutStubRequest = {
  plan: PlanId;
  customerName: string;
  hwidHash: string;
  provider?: PaymentGatewayProvider;
};

export type CheckoutStubResult = {
  ok: false;
  stub: true;
  code: 'PAYMENT_GATEWAY_NOT_CONFIGURED';
  provider: PaymentGatewayProvider;
  plan: PlanId;
  amountToman: null;
  messageFa: string;
  nextStepFa: string;
  documentation: string;
};

/**
 * Documented payment gateway stub ONLY.
 * No live payment provider is wired until the product owner explicitly chooses
 * a gateway, pricing, and settlement model.
 */
export function createPaymentCheckoutStub(request: CheckoutStubRequest): CheckoutStubResult {
  const provider: PaymentGatewayProvider = request.provider ?? 'none';
  return {
    ok: false,
    stub: true,
    code: 'PAYMENT_GATEWAY_NOT_CONFIGURED',
    provider,
    plan: request.plan,
    amountToman: null,
    messageFa: 'درگاه پرداخت آنلاین هنوز توسط مالک محصول انتخاب و متصل نشده است.',
    nextStepFa: 'از دکمه «ارسال درخواست به فروش» استفاده کنید تا تیم فروش قیمت دقیق و کلید لایسنس شما را مستقیماً ارسال کند.',
    documentation: 'docs/payment-gateway-stub.md',
  };
}
