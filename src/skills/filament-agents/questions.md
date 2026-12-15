# Common questions about agents

**How do I make a reviewer with a stronger model?**
Follow *Make one, step by step*. For a security review, use a tag such as `@security`, fill in **Good for**
and **How it thinks**, choose **Read only** and list its models in order.

**Can I run Reviewer on a different model just in this chat?**
Open the gear on the Agents tab and choose Reviewer under **Who runs on what**.

**Why did the agent miss something we discussed?**
Sub-agents receive their brief. The `context` field and the agent's card control what else they see.

**Where are the changes?**
For an editing agent, check its worktree and use **Apply** or `apply_changes`. A verification copy is discarded.

**Why does a card appear before a builder starts?**
Parallelize tasks is off. Choose **Accept** or **Always accept in this chat**.

**How many agents can I run at once?**
Check **Agents at once** for each model under Settings › Providers.

**Why can't my agent ask Orchestrator?**
An orchestrator leads a chat or thread. Pick it on the **Orchestrators** tab or use a thread's `as` field.
