# closed-title

A Claude Code mod that marks a finished session as closed by renaming it to
`[closed] <project> · <topic>`, so closed sessions stand out in `/resume` and in any
tool that lists sessions by title.

It works two ways:

- **`/closed [name]`**: a slash command you type.
- **`close` tool** (`mcp__closed-title__close`): the same rename, called by Claude when you
  ask it in the conversation to close the session (for example "close this session").
  The tool's description tells the model never to call it on its own initiative.

Both build the title the same way and rename the session a moment later through the
built-in `/rename`, then show a toast with the result. In an interactive session the mod
then runs `/exit`, so closing a session is one step. It exits only after a rename that
landed (or when the session already holds the closed title): a failed, unconfirmed or
superseded rename, or a `/clear` or resume in between, leaves the session open. A `-p` run
is renamed and left to end by itself.

The tool's rename and exit wait until Claude's reply is finished, so the model is told to
call it last. It reads labels from finished replies only: the reply that calls it is not
read yet.

## Where the title comes from

The mod expects replies to open with a project label on their first line:

```
📁 <SHORT> · <canonical name> — <topic>
```

For example `📁 WEB · web-shop — Checkout bug` closes as `[closed] WEB · Checkout bug`.

1. A name you pass (`/closed my name`, or the tool's `session_name`) wins; the project from
   the label is put in front unless the name already names a project (it starts with the
   label's short or canonical name, or with a head of its own such as `API · `).
2. Otherwise, a title you set yourself with `/rename` is kept, with the project in front.
3. Otherwise, the newest label gives `<SHORT> · <topic>`.

`[closed]` and `[closed-pending]` tags already in a title are dropped first, and titles are
cut to 80 characters. With neither a label nor a title, nothing is renamed and the mod says so.

## Install

At the prompt of a terminal session:

```
/plugin install closed-title --marketplace PieroJF/closed-title
```

Answer `y` to add the marketplace, then pick a scope.

From a shell:

```
claude plugin install closed-title --marketplace PieroJF/closed-title
```

To develop it, clone the repository and load the folder with `claude --plugin-dir <folder>`
(or list it in `CLAUDE_CODE_PLUGIN_DIRS`).

## Tests

```
claude plugin test .
claude plugin validate .
```

## License

MIT
