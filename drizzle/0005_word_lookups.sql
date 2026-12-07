CREATE TABLE `word_lookups` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`candidate_id` integer NOT NULL,
	`candidate_version` text NOT NULL,
	`status` text NOT NULL,
	`part_of_speech` text,
	`definition` text,
	`sense_confidence` real,
	`example` text,
	`example_origin` text,
	`sentence_ja` text,
	`gloss_ja` text,
	`dictionary_source` text,
	`models` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`candidate_id`) REFERENCES `card_candidates`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `word_lookups_candidate_id_unique` ON `word_lookups` (`candidate_id`);