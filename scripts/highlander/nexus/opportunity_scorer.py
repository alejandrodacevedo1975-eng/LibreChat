class OpportunityScorer:

    def score(self, opportunities):
        if not isinstance(opportunities, list):
            raise ValueError("Las oportunidades deben ser una lista.")

        scored = []

        for item in opportunities:
            confidence = item.get("confidence", 0)

            try:
                confidence = float(confidence)
            except (TypeError, ValueError):
                confidence = 0

            confidence = max(0, min(100, confidence))

            evidence = item.get("evidence", "")
            opportunity = item.get("opportunity", "")

            evidence_score = min(
                100,
                confidence + (20 if evidence else 0)
            )

            clarity_score = 80 if opportunity else 0

            potential_score = round(
                (confidence * 0.5)
                + (evidence_score * 0.3)
                + (clarity_score * 0.2)
            )

            if potential_score >= 80:
                priority = "ALTA"
            elif potential_score >= 60:
                priority = "MEDIA"
            else:
                priority = "BAJA"

            scored.append({
                "opportunity": opportunity,
                "evidence": evidence,
                "confidence": round(confidence),
                "evidence_score": round(evidence_score),
                "clarity_score": round(clarity_score),
                "potential_score": potential_score,
                "priority": priority
            })

        scored.sort(
            key=lambda x: x["potential_score"],
            reverse=True
        )

        for index, item in enumerate(scored, 1):
            item["rank"] = index

        return {
            "total": len(scored),
            "opportunities": scored,
            "top_opportunity": scored[0] if scored else None
        }


if __name__ == "__main__":
    print("📊 OpportunityScorer listo.")
