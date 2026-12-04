CREATE TABLE `candidate_judgments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`candidate_id` integer NOT NULL,
	`candidate_version` text NOT NULL,
	`kind` text NOT NULL,
	`confidence` real NOT NULL,
	`probabilities` text NOT NULL,
	`model` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`candidate_id`) REFERENCES `card_candidates`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `candidate_judgments_candidate_id_unique` ON `candidate_judgments` (`candidate_id`);