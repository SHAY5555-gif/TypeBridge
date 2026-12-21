# AI strip and local agent input (Preview)

In a regular text field, open the TypeBridge keyboard settings and choose **AI** beside Hebrew, English and Chinese. A long press on the writing tools button also opens or closes the strip. A short tap still opens the writing tools. Tap the AI keyboard chip to restore the previous layout. The globe can include AI if you enable that option. The strip has no letter rows while idle, dictating or processing. The settings, writing tools, clipboard and custom instruction editor still open on request.

The choice of layout survives reopening an editor. Changing it leaves speech and translation settings alone. Voice input works without connecting an agent.

## Connect a trusted controller

1. Select TypeBridge Preview as the current Android keyboard once. In AI mode, open keyboard settings and turn on the separate switch for input from an authorized ADB computer. Close settings. The highlighted chip indicates that access is enabled.
2. Use an authorized USB device and an already running local ADB server. Use only trusted hosts. The client filters for USB, but Android shell authorization itself can extend to other enabled debugging transports. Disable wireless debugging if you do not need it.
3. Bind the controller to one exact mirror. In a mirror with the optional adapter installed, focus a regular Android editor and look for the **TypeBridge AI** accessibility element in that window. Reconnect by clicking its indicator after enabling the switch or reconnecting USB.
4. Perform one complete text assignment. Inspect the result in the target app. Do not send keystrokes, a paste, an accessibility edit on the Android target, a newline or a second request for the same action. Submission is a separate user action.
5. Tap the AI keyboard chip, turn off the switch or stop the input service to revoke access. Reconnecting never replays a request. Closing the mirror ends its connection. It does not turn off the Android switch.

This directory is a reference client and an optional build-time integration for a macOS mirror. Installing the keyboard alone does not modify a mirror or install a macOS automation service.

## One action from a macOS controller

The optional `typebridge.insert_text` action is supplied here. Register it with a controller that accepts a complete string. Invoke it in the background while the intended mirror is the key window. The caller supplies no device identifier. The action has no fallback to key events.

```python
import typebridge

result = typebridge.insert_text("测试10")
# Inspect result.request_id, result.status and result.elapsed_ms.
```

Build the action in the same private directory as the instrumented `scrcpy-unicode` executable, `typebridge.py` and `typebridge_agent.py`.

```sh
clang -Wall -Werror -fobjc-arc TBMirrorAction.m -framework Cocoa -framework ApplicationServices -o tb-insert-text
```

The caller must already have macOS Accessibility access. The helper never prompts for it. A non-Python controller can run the same binary with no arguments, write one UTF-8 string to its private stdin without a trailing newline, then close the pipe. It returns JSON containing `requestId`, `status` and `elapsedMs`. The helper checks the exact sibling executable and key window, sets the value once and accepts a result only for the matching UUID and sequence. It never brings a window forward. Keep the action off the mirror's rendering thread.

## Integration contract

Use `TBInstallAgentInput(window, serial, workerURL)` from `TBMirrorInput.m` in the mirror process. Compile with ARC and Cocoa. Bundle `typebridge_agent.py` next to the executable. Pass an absolute file URL and the exact serial resolved by the mirror. Use one link per window. Never infer a target from a title, the last active device or a list index.

- Use the existing agent's complete text operation before converting it into simulated keyboard events. Within the intended key window, the action looks for `AXIdentifier=typebridge.insert_text` with label `TypeBridge AI`. The field accepts a plain string, but automation should use the supplied helper for request tracking. `AXHelp` contains four space-separated fields, the status, sequence, request ID and focus generation. The field never echoes the text.
- Preserve the link's focus predicate. Extend it to reject existing manual text batches. Call `cancel` on a pointer or navigation change and `close` on disconnect. While `reservingText` is true, consume any competing legacy text, digit, Return and keypad events before they reach the mirror's input pipeline.
- Handle one operation at a time. Require a fresh observation of the intended editor before the next action. A change of focus before dispatch cancels the request. An operation that has already reached the editor cannot be recalled.
- A caller that integrates before the mirror event loop can use the Python 3.9+ interface directly instead of the Cocoa adapter. Keep one client open per window, and give it a real focus check. The client defaults to the Preview application. It will not change the selected keyboard or authorize a device.

```python
from typebridge_agent import Agent, Unavailable

def insert_once(serial, is_current, request_id, text):
    try:
        with Agent(serial) as agent:
            editor, status = agent.editor
            if status != "READY":
                return status
            return agent.insert_text(
                text, request_id, editor=editor, focused=is_current
            ).status
    except Unavailable as error:
        return str(error)
```

Keep request IDs unique across reconnects. Deduplication inside the worker is scoped to one connection. For repeated operations, open the client once, outside the action loop. Recheck the editor generation and the mirror's focus for each request.

| Result | Controller behavior |
| --- | --- |
| `READY` | A text editor is available. Confirm the intended target. |
| `PENDING` | Wait for the result. Suppress competing input. |
| `NO_ACTIVE_MIRROR`, `AMBIGUOUS_TARGET`, `ACCESSIBILITY_UNAVAILABLE` | No eligible active window or access. Stop without typing. |
| `IME_NOT_ACTIVE`, `AGENT_DISABLED` | The user must select Preview and enable the input switch in AI mode. |
| `COMMIT_ACCEPTED` | Android accepted one [commitText](https://developer.android.com/reference/android/view/inputmethod/InputConnection#commitText(java.lang.CharSequence,%20int)) call. Verify the displayed result independently. Apps can filter, truncate or ignore the edit. |
| `NOT_SENT`, `FOCUS_CHANGED`, `NO_EDITOR`, `SENSITIVE_FIELD`, `COMPOSING_BUSY` | Stop. Verify focus, the editor and the keyboard state. |
| `UNKNOWN`, lost connection or timeout | Stop and inspect the target. Never retry automatically. |
| Other status | Stop. Do not fall back to another keyboard, clipboard, character events or a different device. |

The client sends a single line of up to 8,192 UTF-16 code units. Password, numeric, private and recognizable verification or payment fields are blocked. Field hints are incomplete in some apps. Avoid secrets. The Android [ADB services](https://android.googlesource.com/platform/packages/modules/adb/+/refs/heads/main/docs/dev/services.md) connection pins the USB transport. A shell-only provider issues a single-use ticket for a local socket. Both endpoints verify the ticket and the input service validates the editor again on its main thread. The agent route does not read editor contents, use a clipboard, launch a network listener or call a speech or translation service.

## Tests

Run `python3 -B -m unittest` in this directory. On macOS the [checks workflow](../../.github/workflows/checks.yml) also compiles and runs the hidden-window test using the synthetic worker. It creates no visible windows and sends no input to a device. See the [app map](../../qa/APP-MAP.md) for Android and cross-device checks.
