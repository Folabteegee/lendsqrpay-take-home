import { Router } from 'express';
import { verifyProviderSignature } from '../../middleware/provider-signature';
import { input, validate } from '../../middleware/validate';
import { fundingWebhookSchema } from './funding.schemas';
import { processFundingEvent } from './funding.service';

export const webhookRouter = Router();

webhookRouter.post('/funding', verifyProviderSignature, validate('body', fundingWebhookSchema), async (req, res) => {
  const outcome = await processFundingEvent(input(req, 'body', fundingWebhookSchema));
  res.status(200).json({ received: true, outcome });
});
