CREATE TABLE `anki_notes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`candidate_id` integer NOT NULL,
	`note_id` text NOT NULL,
	`note_type` text NOT NULL,
	`rendered` text NOT NULL,
	`status` text NOT NULL,
	`suspend_reason` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`candidate_id`) REFERENCES `card_candidates`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `anki_notes_note_id_unique` ON `anki_notes` (`note_id`);