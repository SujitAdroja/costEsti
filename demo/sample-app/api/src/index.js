import express from "express";
import { createServer } from "node:http";
import { Server } from "socket.io";
import pg from "pg";
import Redis from "ioredis";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import Stripe from "stripe";

const app = express();
const http = createServer(app);
const io = new Server(http);
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const cache = new Redis(process.env.REDIS_URL);
const s3 = new S3Client({});
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY ?? "");

app.use(express.json());

app.get("/products", async (_req, res) => {
  const hit = await cache.get("products");
  if (hit) return res.json(JSON.parse(hit));
  const { rows } = await db.query("SELECT * FROM products ORDER BY id DESC LIMIT 50");
  await cache.set("products", JSON.stringify(rows), "EX", 60);
  res.json(rows);
});

app.post("/products/:id/photo", async (req, res) => {
  await s3.send(new PutObjectCommand({ Bucket: process.env.S3_BUCKET, Key: `p/${req.params.id}.jpg`, Body: req.body.data }));
  io.emit("product:updated", req.params.id);
  res.sendStatus(204);
});

app.post("/checkout", async (req, res) => {
  const intent = await stripe.paymentIntents.create({ amount: req.body.amount, currency: "inr" });
  res.json({ clientSecret: intent.client_secret });
});

http.listen(4000, () => console.log("ShopNest API on :4000"));
