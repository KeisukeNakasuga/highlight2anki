CREATE TABLE `card_candidates` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`archive_id` integer NOT NULL,
	`text` text NOT NULL,
	`note` text,
	`title` text NOT NULL,
	`authors` text NOT NULL,
	`location` integer,
	`withdrawn_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`archive_id`) REFERENCES `archive`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `card_candidates_archive_id_unique` ON `card_candidates` (`archive_id`);