CREATE TABLE `sentence_explanations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`candidate_id` integer NOT NULL,
	`candidate_version` text NOT NULL,
	`translation_ja` text NOT NULL,
	`grammar_ja` text NOT NULL,
	`model` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`candidate_id`) REFERENCES `card_candidates`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sentence_explanations_candidate_id_unique` ON `sentence_explanations` (`candidate_id`);