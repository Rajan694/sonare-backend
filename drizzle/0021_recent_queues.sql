CREATE TABLE "recent_queues" (
	"user_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"source_key" text,
	"playing_from" jsonb,
	"tracks" jsonb NOT NULL,
	"track_count" integer NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"position_ms" integer DEFAULT 0 NOT NULL,
	"shuffle" boolean DEFAULT false NOT NULL,
	"repeat" text DEFAULT 'off' NOT NULL,
	"name" text NOT NULL,
	"name_state" text NOT NULL,
	"last_played_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "recent_queues_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
ALTER TABLE "recent_queues" ADD CONSTRAINT "recent_queues_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "recent_queues_user_source_idx" ON "recent_queues" USING btree ("user_id","source_key");