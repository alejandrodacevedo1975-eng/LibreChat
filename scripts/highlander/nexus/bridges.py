"""Offline contracts adapted from the NEXUS OpenHands and OpenManus bridges."""
import json

from recovered import AgentReachBridge


def openhands_answer(stdout):
    answer = None
    for line in stdout.splitlines():
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            continue
        message = event.get("llm_message", {})
        if message.get("role") == "assistant":
            for item in message.get("content", []):
                if item.get("type") == "text":
                    answer = item.get("text")
    return answer or "OpenHands terminó la misión, pero no devolvió texto."


def openmanus_answer(stdout):
    return stdout.strip() or "OpenManus terminó sin devolver texto."


def fixture_bridge(name, fixture):
    if name == "openhands":
        return openhands_answer(fixture)
    if name == "openmanus":
        return openmanus_answer(fixture)
    if name == "agent_reach":
        return AgentReachBridge(lambda _: fixture).read_url("https://example.invalid/bridge")
    raise ValueError("nexus_bridge_denied")
