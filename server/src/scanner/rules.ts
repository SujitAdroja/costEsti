// Our rules file: fills the stack-analyser gaps (BullMQ, Kafka clients, cron ...) and maps tools to needs.
import type { NeedType } from "../engine/types.js";

export const NEED_LABELS: Record<string, string> = {
  app_server: "App server (Node)",
  postgresql: "PostgreSQL",
  redis: "Redis cache",
  object_storage: "File storage and downloads",
  worker: "Background worker server",
  websockets: "Always-on server (WebSockets)",
  cron: "Scheduled jobs",
  payments: "Payment gateway (fees outside hosting)",
  search: "Search",
  video: "Video",
  reports: "Reports",
  ai: "AI / LLM calls",
  mongodb: "MongoDB",
  mysql: "MySQL",
  region_india: "Data stored in India",
  scale_to_zero: "Containers that scale to zero",
  company_hardware: "Runs on company hardware",
  high_availability: "High availability (99.9% uptime)",
  backups: "Daily backups",
  support: "Vendor support",
  ban_host: "Host banned by company",
};

/** stack-analyser tech key -> need. */
export const TECH_TO_NEED: Record<string, NeedType> = {
  postgresql: "postgresql",
  "aws.rds": "postgresql",
  "azure.postgres": "postgresql",
  "gcp.sql": "postgresql",
  "supabase.postgres": "postgresql",
  "vercel.postgres": "postgresql",
  redis: "redis",
  "aws.elasticache": "redis",
  "azure.redis": "redis",
  "gcp.memorystore": "redis",
  "upstash.redis": "redis",
  "aws.s3": "object_storage",
  "azure.storage": "object_storage",
  "gcp.gcs": "object_storage",
  socketio: "websockets",
  stripe: "payments",
  apache_kafka: "worker",
  rabbitmq: "worker",
  "aws.sqs": "worker",
  "gcp.pubsub": "worker",
  elasticsearch: "search",
  "aws.opensearch": "search",
  openai: "ai",
  anthropic: "ai",
  mongodb: "mongodb",
  mysql: "mysql",
};

/** npm dependency -> need. Runs on every package.json the scanner finds. */
export const DEPENDENCY_RULES: { match: RegExp; need: NeedType }[] = [
  { match: /^(pg|postgres|pg-promise|@neondatabase\/serverless|@vercel\/postgres|slonik)$/, need: "postgresql" },
  { match: /^(ioredis|redis|@redis\/client|@upstash\/redis)$/, need: "redis" },
  { match: /^(bullmq|bull|bee-queue|kafkajs|@confluentinc\/kafka-javascript|amqplib|amqp-connection-manager|@aws-sdk\/client-sqs|pg-boss|graphile-worker)$/, need: "worker" },
  { match: /^(node-cron|cron|node-schedule|croner|agenda)$/, need: "cron" },
  { match: /^(@aws-sdk\/client-s3|aws-sdk|multer-s3|@google-cloud\/storage|@azure\/storage-blob|minio)$/, need: "object_storage" },
  { match: /^(socket\.io|ws|uWebSockets\.js|@fastify\/websocket)$/, need: "websockets" },
  { match: /^(stripe|razorpay|@paypal\/checkout-server-sdk|braintree)$/, need: "payments" },
  { match: /^(@elastic\/elasticsearch|meilisearch|algoliasearch|typesense|@opensearch-project\/opensearch)$/, need: "search" },
  { match: /^(fluent-ffmpeg|@ffmpeg\/ffmpeg|@mux\/mux-node)$/, need: "video" },
  { match: /^(pdfkit|puppeteer|exceljs|@react-pdf\/renderer)$/, need: "reports" },
  { match: /^(openai|@anthropic-ai\/sdk|@google\/generative-ai|langchain|@langchain\/core)$/, need: "ai" },
  { match: /^(mongodb|mongoose)$/, need: "mongodb" },
  { match: /^(mysql|mysql2)$/, need: "mysql" },
];

export const SERVER_FRAMEWORKS = ["express", "fastify", "koa", "@nestjs/core", "@hapi/hapi", "next", "hono", "restify", "socket.io", "@remix-run/node", "nuxt"];

/** docker-compose image -> need. */
export const COMPOSE_IMAGE_RULES: { match: RegExp; need: NeedType }[] = [
  { match: /(^|\/)(postgres|postgis\/postgis|bitnami\/postgresql)(:|$)/, need: "postgresql" },
  { match: /(^|\/)(redis|bitnami\/redis|valkey\/valkey)(:|$)/, need: "redis" },
  { match: /(^|\/)(minio\/minio|minio)(:|$)/, need: "object_storage" },
  { match: /(^|\/)(elasticsearch|opensearchproject\/opensearch|getmeili\/meilisearch|typesense\/typesense)(:|$)/, need: "search" },
  { match: /(^|\/)(rabbitmq|confluentinc\/cp-kafka|bitnami\/kafka|apache\/kafka)(:|$)/, need: "worker" },
  { match: /(^|\/)(mongo)(:|$)/, need: "mongodb" },
  { match: /(^|\/)(mysql|mariadb)(:|$)/, need: "mysql" },
];
