import json
from datetime import datetime, timezone


class ViralAnalyzer:

    MAX_AGE_DAYS = 365

    def analyze(self, videos):
        if not videos:
            return {
                "total_videos": 0,
                "analysis": [],
                "patterns": []
            }

        analysis = []
        discarded = 0

        for video in videos:
            title = video.get("title") or ""
            views = video.get("views") or 0
            duration = video.get("duration") or 0
            upload_date = video.get("upload_date")

            age_days = self.calculate_age_days(upload_date)

            # DESCARTAR VIDEOS DE MÁS DE 30 DÍAS
            if age_days > self.MAX_AGE_DAYS:
                discarded += 1
                continue

            views_per_minute = (
                views / (duration / 60)
                if duration > 0 else 0
            )

            views_per_day = views / max(age_days, 1)
            views_per_hour = views / max(age_days * 24, 1)

            analysis.append({
                "title": title,
                "channel": video.get("channel"),
                "views": views,
                "duration": duration,
                "upload_date": upload_date,
                "age_days": age_days,
                "views_per_minute": round(views_per_minute, 2),
                "views_per_day": round(views_per_day, 2),
                "views_per_hour": round(views_per_hour, 2)
            })

        self.calculate_viral_scores(analysis)

        analysis.sort(
            key=lambda x: x["viral_score"],
            reverse=True
        )

        patterns = self.detect_patterns(analysis)

        return {
            "total_videos": len(analysis),
            "discarded_old_videos": discarded,
            "analysis": analysis,
            "patterns": patterns
        }

    def calculate_age_days(self, upload_date):
        if not upload_date:
            return 0

        try:
            published = datetime.strptime(
                upload_date,
                "%Y%m%d"
            ).replace(tzinfo=timezone.utc)

            now = datetime.now(timezone.utc)

            return max(
                (now - published).days,
                1
            )

        except (ValueError, TypeError):
            return 0

    def calculate_viral_scores(self, videos):
        if not videos:
            return

        max_views = max(
            v["views"] for v in videos
        ) or 1

        max_views_per_hour = max(
            v["views_per_hour"] for v in videos
        ) or 1

        for video in videos:

            views_score = (
                video["views"] / max_views
            ) * 30

            velocity_score = (
                video["views_per_hour"] /
                max_views_per_hour
            ) * 50

            # BONIFICACIÓN POR SER MUY RECIENTE
            age = video["age_days"]

            if age <= 2:
                freshness_bonus = 20
            elif age <= 7:
                freshness_bonus = 15
            elif age <= 14:
                freshness_bonus = 10
            else:
                freshness_bonus = 5

            video["viral_score"] = round(
                min(
                    views_score +
                    velocity_score +
                    freshness_bonus,
                    100
                ),
                2
            )

    def detect_patterns(self, videos):
        patterns = []

        titles = [
            v["title"].lower()
            for v in videos
        ]

        keywords = [
            "inteligencia artificial",
            "ia",
            "ai",
            "chatgpt",
            "tutorial",
            "curso",
            "cómo",
            "how",
            "herramientas"
        ]

        for keyword in keywords:
            count = sum(
                keyword in title
                for title in titles
            )

            if count >= 2:
                patterns.append({
                    "type": "keyword",
                    "value": keyword,
                    "frequency": count
                })

        durations = [
            v["duration"]
            for v in videos
            if v["duration"] > 0
        ]

        if durations:
            average = (
                sum(durations) /
                len(durations)
            )

            patterns.append({
                "type": "average_duration_seconds",
                "value": round(average, 2)
            })

        return patterns


if __name__ == "__main__":
    analyzer = ViralAnalyzer()

    videos = [
        {
            "title": "Curso de Inteligencia Artificial",
            "channel": "Canal A",
            "views": 100000,
            "duration": 600,
            "upload_date": "20260101"
        },
        {
            "title": "Las mejores herramientas de IA",
            "channel": "Canal B",
            "views": 250000,
            "duration": 480,
            "upload_date": "20260801"
        }
    ]

    print(
        json.dumps(
            analyzer.analyze(videos),
            ensure_ascii=False,
            indent=2
        )
    )
