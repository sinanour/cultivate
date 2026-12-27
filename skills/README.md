# Cultivate skills

Skills are instructions and scripts that teach an AI agent, such as Claude, to do a particular job well with Cultivate's
tools. Each sub-folder is one skill.

| Skill | What it does |
| --- | --- |
| [cultivate-cycle-report](cultivate-cycle-report/SKILL.md) | Writes a two-page Word report, with the narrative on one page and the visuals on the other, on a cycle of growth in a cluster, neighbourhood or other geographic area, focused on movement through the educational activities. It reads from Cultivate and never changes records. |

## Using a skill

1. Connect your agent to Cultivate. See [Connecting an AI Agent](../docs/MCP.md). Read-only access is enough for the
   cycle report.
2. Download this repository and zip the skill's folder, so that the zip contains the folder itself:

   ```bash
   cd skills
   zip -r cultivate-cycle-report.zip cultivate-cycle-report
   ```

3. In Claude, upload the zip file where you manage your skills. Your organization may need to allow this. With Claude
   Code, copy the folder to `~/.claude/skills/` instead.
4. Ask for what you need, for example: *"Write a cycle report for Northgate from 16 July to 14 October."*

The cycle report needs an agent that can run Python and read web pages, because it consults recent messages of the
Universal House of Justice each time.

## Privacy

Reports leave out the names of people, homes and activities, but the agent does read participation records, including
names and birthdates, to work out the figures. Use a skill only with an agent you are content to share that data with.
