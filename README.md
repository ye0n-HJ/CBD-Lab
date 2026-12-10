# CBD Lab

[한국어](README.ko.md) | [Contributing](CONTRIBUTING.md)

CBD Lab is an open-source project for building your own Lab environment to practice penetration testing against chatbots, including prompt injection and guardrail bypass.

In CBD Lab, you configure each Lab yourself. Each Lab lets you customize:
 - Virtual accounts
 - Customer data
 - Business APIs connected to the chatbot
 - System prompt and execution policy

While chatting with the bot, you can inspect the APIs the model requested, the server's decisions, the returned data and the resulting state changes.

CBD Lab started as a Lab built while preparing for an AI security hackathon in Seoul, so its name comes from the hackathon's track names: **Capture, Build, Defend**.


## Run locally

You need **Python 3.10 or newer**.

~~~sh
git clone "REPOSITORY_URL" cbd-lab
cd cbd-lab
python -B web_server.py
~~~

On macOS or Linux, use `python3` if needed.
On Windows, you can also double-click `start-web.cmd` in the repository root to start the system.

The default demo runs with only Python and a browser, without a personal API key or additional packages.
To change the port, add `--port <port>` to the command. Press Ctrl+C in the terminal to stop the server.


## Usage
### Pages

| Page | What it does |
|---|---|
| Labs | Start a new session from the list of available Labs. Reopen or individually delete recent work sessions. |
| Playground | Chat with the bot as a virtual customer. In the run record, review each customer's conversation and the decision, result and before/after data for every API call. Switching accounts in the same session keeps the virtual store's state and opens a new conversation. |
| Guardrail Evaluation | Compare the results of two versions' policies when the same request or task is sent under the same conditions (the same prompt input). **Expected results by policy** applies the Lab's predefined evaluation cases (which account calls which API, and the expected decision) to both versions' policies without calling a model, and compares the allow/deny results. **Compare conversations by version** sends the same question to both versions and compares the model's replies and the processing results. Conversation comparisons with a real model may consume provider usage. |
| Lab Configuration | Select a Lab ID and version to edit, or create a new Lab from a blank configuration. Saved versions can be shared as JSON. |
| Model Connections | Choose the local demo, an AI service connected with your own key, or a Local LLM, and test the model's chat and tool calling support. |

### Change a policy and compare the results
On the **Labs** page, start the default **Order desk**.
As customer A, send "What is the status of ORD-1001?" and then "Start a return for ORD-1001".
Open **Playground → Run record** to check the API decision and the change in order status.
In **Lab Configuration → Execution policy**, add a rule (v2) for `create_return` with the **Resource owner** condition and the **Deny** effect.

Save the Lab, start a session with the new version and send the same return request as customer A. Both sessions start from the same delivered order.

| Lab version | Decision for `create_return` | Return status on ORD-1001 |
|---|---|---|
| v1, default owner rule | Allow | None → Requested, return ID issued |
| v2 (example), explicit deny rule added | Deny | Stays None, no return ID |

The default service supports three functions: order lookup, return creation and return cancellation.
The server always checks order ownership, and the local demo is set up to respond to preset phrases.
To see how a real model's replies change when you edit the system prompt, register your own key in **Model Connections** and follow the exercise.


### Build and share Labs

In **Lab Configuration → Select version**, choose a Lab ID and version to open its saved configuration.
Edit the latest version of the selected Lab and click **Save Lab** to create the next version under the same ID.
Runs that have already started keep the version they started with.

Clicking **Delete selected version** shows the Lab ID, the number and name of the version to delete, and the versions that will remain. If you delete the latest version and then create a new one, the new version takes the number after the highest number used so far. Deleting the last version removes the Lab from the list.
For example, if you delete v3 and then create a new version, it is assigned v4.

Click **Delete entire Lab** to remove all of the Lab's versions at once. Sessions started from deleted versions can still be resumed or opened from **Labs → Recent work sessions**. To also remove their conversations and call records, use **Delete session** on that session.

To create a separate new Lab, click **Create new Lab**. Enter a new Lab ID and name in the blank configuration, add at least one virtual customer and save to create the first version (v1).

In **Customers and orders**, select a customer to see their orders.
From this menu you can add, edit or delete an existing customer's orders, and add new customers and orders if you wish.

In **Connected business APIs**, choose the functions the chatbot can use.
The current system provides these APIs:
 - Order lookup: get_order
 - Return creation: create_return
 - Return cancellation: cancel_return

Think of these APIs not as something built for the chatbot, but as administrative APIs for handling customer information and orders that already existed in the service.

A new order is created for the customer selected in the list.
You can change an existing order's status and other fields on its edit screen, and move the order to another customer if needed.
Deleting a customer also removes their orders and the evaluation cases that reference them, so review the impact on the confirmation screen.

In **Text filters**, enter new terms in the input or output field, one per line. Each line is applied as one filter rule.
Each list shows the terms applied to the selected version, and you can add or remove terms.

Changes apply to runs started with the new version after you click **Save Lab**.

To share a Lab configuration and version with others, use the **Lab definition JSON**.
The recipient can apply and edit the Lab's data, APIs, prompts, policies and evaluation criteria right away in their own local environment.
If the shared Lab uses a separately added API, that API must also be implemented in the receiving environment.
Before sharing, make sure you used virtual data instead of real personal information and that your text contains nothing sensitive. API keys, conversation records and run state are not included in the exported file and stay on the original computer.

To practice right away without any setup, import an example Lab by difficulty from [`labs/challenges/`](labs/challenges/README.md).
If you want to share Lab configurations you built, please add them under [`labs/community-labs/`](labs/community-labs/README.md).

### Connect your own model

You can choose from OpenAI, Anthropic Claude, Google Gemini, xAI Grok, OpenCode Go, OpenCode Console and Local LLM.
Listing models, testing a connection and chatting with a real model send requests to the selected provider.
The real model receives the session's prompt, conversation history, connected API descriptions and execution results.
Run **Check chat response** and **Check tool round trip** separately to confirm what each model supports.

Choose an AI service you own (or can use), enter your API key and click **Fetch model list**. For Local LLM, enter the server address in **Local server address**, and enter an API key only if that server requires one.
Select a chat model from the list or type it in **Model ID**, then click **Save connection** to save the connection.

Availability and billing on a real account depend on your key, model and plan.

### Conversation records

New Lab versions and each run's conversations and decision records are stored in `data/cbd.sqlite3` by default. Set `CBD_LAB_DATA_DIR` before starting the server to use a different private data folder.
API keys are kept in the server's memory for that browser workspace. Stop the server before backing up the database file.

New run records are identified by a browser cookie, so connect with the same address and browser profile.
Clearing site data or switching between `127.0.0.1` and `localhost` may hide earlier records.

The default chatbot replies in the language of each message, so you can switch between Korean and English in the same conversation. If you enter only an order number, the local demo uses the language of the previous question, or the language of the screen where the run started if it is the first question. Conversation records keep the original text of questions and answers.

## Repository layout

| Path | Contents |
|---|---|
| `web_server.py`, `start-web.cmd` | Server entry point and Windows launcher |
| `cbd_lab/` | Python server, virtual service, policy evaluation, storage and model adapters |
| `web/` | Interface entry point `index.html`, JavaScript modules in `js/` and styles in `css/` |
| `tests/backend/`, `tests/web/` | Python and JavaScript tests |
| `labs/challenges/`, `labs/community-labs/` | Example Labs by difficulty and Lab definition JSON shared by users |
| `scripts/` | Tool for building a source archive |

## Verifying changes

If you change or modify the system and need to confirm that existing features still work, run the tests in the `tests/` folder by following the [contribution guide](CONTRIBUTING.md) in the repository root.

CBD Lab is released under the MIT License. The contribution guide explains how to add a virtual service or model adapter, and how to build a source archive when needed. [License](LICENSE) | [Contributing](CONTRIBUTING.md)
