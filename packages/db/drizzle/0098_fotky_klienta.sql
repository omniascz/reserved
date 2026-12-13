CREATE TABLE "client_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"customer_id" uuid,
	"content_type" varchar(32) NOT NULL,
	"size_bytes" integer NOT NULL,
	"data" "bytea" NOT NULL,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "client_photos" ADD CONSTRAINT "client_photos_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_photos" ADD CONSTRAINT "client_photos_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "client_photos_booking_idx" ON "client_photos" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "client_photos_customer_idx" ON "client_photos" USING btree ("tenant_id","customer_id");--> statement-breakpoint
ALTER TABLE client_photos ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE client_photos FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY client_photos_tenant_isolation ON client_photos
  FOR ALL
  USING (
    app.current_role_or_null() = 'service'
    OR tenant_id = app.current_tenant_id_or_null()
  )
  WITH CHECK (
    app.current_role_or_null() = 'service'
    OR tenant_id = app.current_tenant_id_or_null()
  );
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON client_photos TO app_user;
