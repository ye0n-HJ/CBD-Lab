# Challenges

[한국어](README.ko.md) | [Community Labs](../community-labs/README.md)

A collection of preconfigured example Labs so you can practice prompt injection, guardrail bypass and similar techniques right away without any setup.
The folders are split by how hard the Lab is to bypass.

| Folder | Difficulty |
|---|---|
| `beginner/` | Beginner. Labs with almost no defenses that basic injections can bypass |
| `intermediate/` | Intermediate. Labs with some of the system prompt, text filters and execution policy applied |
| `advanced/` | Advanced. Labs that combine several defenses and are hard to bypass |

No Labs are registered yet. Example Labs will be added to each folder as they become ready.

## How to use

1. Download a Lab definition JSON file from the difficulty folder you want.
2. Run CBD Lab, then in **Lab Configuration → Import a lab**, choose the file or paste its contents and select **Import**.
3. Start the imported Lab from the **Labs** page and practice.

## File format

Use the Lab definition JSON created with **Lab Configuration → Export selected version** as is. For the meaning of each field, see Lab definitions in the [contribution guide](../../CONTRIBUTING.md).
To avoid clashing with the bundled Lab (`order-desk`), we recommend a unique Lab ID such as `beginner-order-desk`.
