// region sign-in
import express from "express";
import { Loyaltte } from "@loyaltte/node";

const app = express();
app.use(express.json());

app.post("/loyaltte/sign-in", (req, res) => {
  const customerId = req.session?.customerId; // YOUR login: never trust an id sent by the app
  if (!customerId) return res.sendStatus(401);

  const { installId } = req.body; // the app sends the SDK's install id
  if (typeof installId !== "string" || !/^[A-Za-z0-9._:-]{8,128}$/.test(installId))
    return res.sendStatus(400);

  res.set("Cache-Control", "no-store").json(
    Loyaltte.signIdentity({
      secret: process.env.LOYALTTE_IDENTIFY_SECRET!, // lps_…, from Settings › App push
      customerId,
      installId, // the signature then works for that install only
    }),
  );
});
// endregion
