CREATE TABLE "piped_hosts" (
	"device_uuid" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"api_url" text NOT NULL,
	"role" text DEFAULT 'standby' NOT NULL,
	"priority" integer DEFAULT 100 NOT NULL,
	"epoch" integer DEFAULT 0 NOT NULL,
	"last_ts" bigint DEFAULT 0 NOT NULL,
	"version" text,
	"network" text DEFAULT 'unknown' NOT NULL,
	"metered" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'unknown' NOT NULL,
	"failures" integer DEFAULT 0 NOT NULL,
	"retry_at" timestamp,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
