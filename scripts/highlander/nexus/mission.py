"""Fixture-only worker for CORE. This module has no live transport."""
import contextlib
import io
import json
import sys
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlsplit

from bridges import fixture_bridge
from content_factory import ContentFactory
from recovered import (AgentReachBridge, IdeaGenerator, ReasoningEngine, VideoAnalyzer,
                       get_transcript, get_video_details, search_youtube)


def run_mission(kind, topic, fixtures, previous=None):
    if previous and isinstance(fixtures.get("correction"), dict):
        fixtures = {**fixtures, **fixtures["correction"]}
    videos = fixtures.get("videos", [])
    by_url = {video["webpage_url"]: video for video in videos}

    def youtube_url(url):
        parsed = urlsplit(url)
        if (parsed.scheme != "https" or parsed.netloc != "www.youtube.com"
                or parsed.path != "/watch" or parsed.fragment or url not in by_url):
            raise ValueError("youtube_fixture_denied")
        return url

    def command(args, **_):
        if args[0] != "yt-dlp":
            raise ValueError("command_denied")
        if "--flat-playlist" in args:
            return SimpleNamespace(returncode=0, stdout="\n".join(map(json.dumps, videos)), stderr="")
        if "--dump-single-json" in args:
            return SimpleNamespace(returncode=0, stdout=json.dumps(by_url[youtube_url(args[-1])]), stderr="")
        if "--write-subs" in args:
            transcript = fixtures["transcripts"].get(youtube_url(args[-1]))
            if transcript:
                Path(args[args.index("-o") + 1] + ".en.vtt").write_text(transcript, encoding="utf-8")
            return SimpleNamespace(returncode=0, stdout="", stderr="")
        raise ValueError("command_denied")

    reasoning = ReasoningEngine(lambda _: json.dumps(fixtures["reasoning"]))
    evaluator = ReasoningEngine(lambda _: json.dumps(fixtures["evaluation"]))
    if kind == "marketing":
        with contextlib.redirect_stdout(io.StringIO()):
            result = ContentFactory(
                lambda query, limit: search_youtube(query, limit, run=command),
                lambda url: get_video_details(youtube_url(url), run=command),
                lambda url: get_transcript(youtube_url(url), run=command),
                VideoAnalyzer(lambda _: fixtures["video_summary"]),
                reasoning, IdeaGenerator(lambda _: json.dumps(fixtures["ideas"])),
            ).run(topic, search_limit=10, top_count=3, idea_count=3)
    elif kind == "research":
        pages = fixtures["pages"]

        def read(url):
            parsed = urlsplit(url)
            if parsed.scheme != "https" or parsed.netloc != "example.invalid":
                raise ValueError("research_destination_denied")
            return pages[url]

        reach = AgentReachBridge(read)
        sources = [reach.read_url(url) for url in pages]
        result = {"sources": sources, "reasoning": reasoning.reason(topic, {"sources": sources})}
    else:
        raise ValueError("mission_denied")
    review = evaluator.evaluate(topic, {"check": kind, "previous_fault": previous}, result)
    return {"result": result, "review": review}


if __name__ == "__main__":
    request = json.loads(sys.argv[1])
    if request["kind"] == "bridge":
        print(json.dumps(fixture_bridge(request["bridge"], request["fixture"])))
    else:
        print(json.dumps(run_mission(request["kind"], request["topic"], request["fixtures"], request.get("previous"))))
