# Community Labs

[한국어](README.ko.md) | [Challenges](../challenges/README.md)

A folder for sharing Lab configurations that CBD Lab users have built themselves.
You can import Labs that others have shared and test them as is, or share your own.

## Import and use

1. Download the Lab definition JSON file you want from this folder.
2. Run CBD Lab, then in **Lab Configuration → Import a lab**, choose the file or paste its contents and select **Import**.
3. Start the imported Lab from the **Labs** page.

## Share your Lab

1. Create a definition JSON file for the Lab you want to share with **Lab Configuration → Export selected version**.
2. We recommend naming the file `author-lab-name.json`. Example: `ye0n-HJ-order-desk-filter.json`
3. Add the file to this folder (`labs/community-labs/`) and open a pull request. It helps to briefly describe the Lab's purpose, the defenses applied and the expected difficulty in the pull request.

Check before sharing.
- Make sure you used virtual data instead of real personal information and that your text contains nothing sensitive.
- API keys, conversation records and run state are not included in the exported file.
- A Lab that uses a separately added API needs the same API implementation on the receiving side, so describe the required extension as well.
- Choose a unique Lab ID so it does not clash with other Labs.
