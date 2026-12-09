from content_pattern_analyzer import ContentPatternAnalyzer
from opportunity_scorer import OpportunityScorer
from viral_analyzer import ViralAnalyzer


def analyze_with_urls(videos):
    # Run the original ranking over stable row positions, including duplicate titles.
    indexed = [{**video, "channel": index} for index, video in enumerate(videos)]
    result = ViralAnalyzer().analyze(indexed)
    for row in result["analysis"]:
        original = videos[row["channel"]]
        row["channel"] = original.get("channel")
        row["url"] = original["url"]
    return result


class ContentFactory:
    def __init__(self, search, details, transcript, video, reasoning, ideas):
        self.search = search
        self.details = details
        self.transcript = transcript
        self.video = video
        self.reasoning = reasoning
        self.ideas = ideas

    def run(self, topic, search_limit=50, top_count=10, idea_count=10):
        if not topic or not topic.strip():
            raise ValueError("NEXUS necesita un tema válido.")

        topic = topic.strip()

        print(f"Buscando contenido sobre: {topic}")

        videos = self.search(topic, search_limit)

        enriched = []
        discarded = 0

        for i, video in enumerate(videos, 1):
            try:
                details = self.details(video["url"])

                if not details.get("upload_date"):
                    discarded += 1
                    continue

                if not details.get("views"):
                    discarded += 1
                    continue

                enriched.append(details)

                print(
                    f"\rMetadata válida: {i}/{len(videos)}",
                    end="",
                    flush=True
                )

            except (ValueError, RuntimeError, KeyError, TypeError):
                discarded += 1

        print()

        viral_result = analyze_with_urls(enriched)

        top_videos = viral_result["analysis"][:top_count]

        # Análisis profundo: solo los 3 videos principales
        deep_analysis = []

        for i, video in enumerate(top_videos[:3], 1):
            print(f"\nAnalizando video profundo {i}/3: {video.get('title', '')}")

            try:
                transcript_result = self.transcript(video["url"])

                if not transcript_result.get("success"):
                    deep_analysis.append({
                        "video": video,
                        "success": False,
                        "message": transcript_result.get("message")
                    })
                    continue

                analysis = self.video.analyze(
                    transcript_result["transcript"],
                    title=video.get("title", "")
                )

                deep_analysis.append({
                    "video": video,
                    "success": True,
                    "analysis": analysis
                })

            except (ValueError, RuntimeError, KeyError, TypeError) as e:
                deep_analysis.append({
                    "video": video,
                    "success": False,
                    "message": str(e)
                })

        pattern_result = ContentPatternAnalyzer().analyze(
            top_videos
        )

        # NEXUS REASONING ENGINE
        research = {
            "top_videos": top_videos,
            "patterns": pattern_result,
            "deep_analysis": deep_analysis
        }

        try:
            reasoning_result = self.reasoning.reason(
                topic=topic,
                research=research
            )
        except (ValueError, RuntimeError, KeyError, TypeError) as e:
            print(f"⚠️ Reasoning Engine falló: {e}")
            reasoning_result = {
                "objective": topic,
                "observations": [],
                "inferences": [],
                "opportunities": [],
                "risks": [f"Error temporal del Reasoning Engine: {e}"],
                "recommendation": "Reintentar el razonamiento.",
                "next_action": "Reintentar el análisis."
            }

        # NEXUS OPPORTUNITY SCORER
        scoring_result = OpportunityScorer().score(
            reasoning_result.get("opportunities", [])
        )

        idea_result = self.ideas.generate(
            pattern_result,
            topic=topic,
            count=idea_count,
            deep_analysis=deep_analysis
        )

        return {
            "topic": topic,
            "videos_found": len(videos),
            "videos_enriched": len(enriched),
            "videos_discarded": discarded,
            "top_videos": top_videos,
            "patterns": pattern_result,
            "deep_analysis": deep_analysis,
            "reasoning": reasoning_result,
            "opportunity_scoring": scoring_result,
            "ideas": idea_result
        }

