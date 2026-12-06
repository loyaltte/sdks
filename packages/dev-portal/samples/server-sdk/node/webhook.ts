// region webhook
import express from "express";
import { Loyaltte, WebhookSignatureError } from "@loyaltte/node";

const app = express();

// express.raw, NOT express.json: the signature covers the bytes exactly as they arrived
app.post("/loyaltte/webhooks", express.raw({ type: "application/json" }), (req, res) => {
  try {
    const event = Loyaltte.webhooks.constructEvent({
      secret: process.env.LOYALTTE_WEBHOOK_SECRET!, // whsec_…
      header: req.get("Loyaltte-Signature"),
      rawBody: req.body, // a Buffer
    });
    // event.id is unique: ignore one you have handled. Any 2xx counts as delivered.
    // handle event.type and event.data here
    res.sendStatus(200);
  } catch (error) {
    if (error instanceof WebhookSignatureError) return res.sendStatus(400);
    throw error;
  }
});
// endregion
