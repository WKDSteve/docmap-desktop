-- The Rules tab with the author's own ruleset and an agent run with a real model: both need this machine, a running
-- ai-desktop and, for the cloud part, a key. No sheet starts a run or asks a model. What the sheets of the real window
-- measure is not asked again: the list with hundreds of rules, the filters and the trust dialog (rules-scale,
-- rules-tab), what the run dialog says and when Start stays off (rules-run-dialog), accept, waive and reject
-- (rules-run-decide), the stale checklist items up to the dialog (checklist-items).
--   testing sheets step handtest-rules
return {
	id = "docmap-desktop.handtest-rules",
	title = "docmap-desktop: the Rules tab with the real ruleset, a run and a chat with a real model",
	task = "docmap-desktop/abnahme-runde-docmap-desktop-in-der-echten-app-im-browser",
	engine = "manual",
	steps = {
		{ ask = "The installed app with the ruleset of $RULES_VAULT: the list comes, with the real families?" },
		{ ask = "After a change to a file of the ruleset, Trust... says that it changed?" },
		{
			ask = "The tab in light and dark: the state of a rule is clear from form and word, without red and green?",
		},
		{ ask = "With ai-desktop running, the run dialog shows its address and which cloud backends have a key?" },
		{
			ask = "A local run (Ollama) over two or three manual rules with agent.scopes: it runs, proposals appear"
				.. " request by request, the token count is there?",
		},
		{
			ask = "Pause and resume work, cancel works, and a run that was going when the app closed is paused when"
				.. " the app opens again?",
		},
		{
			ask = "A cloud run in a project whose .rules.json has agent.backends: the line says that files leave this"
				.. " machine and to which backend, and the button repeats it?",
		},
		{ ask = "A finding opens its file in the editor, at the quoted line?" },
		{
			ask = "In a row, the state, the proposal and the check of the evidence are easy to tell apart, and"
				.. ' "no violation found" reads as what it is?',
		},
		{
			ask = "Chat about a rule: opening it sends nothing, the lines above the input name the target and what goes"
				.. " along, the answer streams, Cancel stops it at once?",
		},
		{
			ask = "In the chat, an allowed file is added to the context, .env is not sent, and a long conversation says"
				.. " that it was shortened?",
		},
		{
			ask = "The chat made into a proposal says that it comes from the chat and can be accepted; a model that"
				.. ' forgets the JSON at the end gives "unclear"?',
		},
		{
			ask = "One stale checklist item, a local run, accepted: the answer stands next to the item with model and"
				.. " day, the item stays stale, and git diff shows the checklist file unchanged?",
		},
	},
}
