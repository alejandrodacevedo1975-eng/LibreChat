"""Offline adaptations of NEXUS-RECUPERACION. External transports are injected."""
import json
import tempfile
from datetime import datetime, timezone, timedelta
from pathlib import Path


class IdeaGenerator:
    def __init__(self, ask_ai):
        self._ask_ai = ask_ai

    def _extract_json(self, text):
        text = text.strip()

        if text.startswith("```"):
            lines = text.splitlines()

            if lines and lines[0].startswith("```"):
                lines = lines[1:]

            if lines and lines[-1].strip() == "```":
                lines = lines[:-1]

            text = "\n".join(lines).strip()

        start = text.find("{")
        end = text.rfind("}")

        if start == -1 or end == -1:
            raise ValueError(
                "NEXUS no recibió un JSON válido del modelo."
            )

        return json.loads(text[start:end + 1])


    def generate(
        self,
        analysis,
        topic,
        count=10,
        deep_analysis=None
    ):
        if not topic or not topic.strip():
            raise ValueError(
                "NEXUS necesita un tema válido."
            )

        if count < 1:
            raise ValueError(
                "La cantidad de ideas debe ser mayor que 0."
            )

        topic = topic.strip()
        deep_analysis = deep_analysis or []

        patterns = analysis.get("patterns", {})

        top_keywords = analysis.get(
            "top_keywords",
            []
        )

        title_structures = patterns.get(
            "title_structures",
            []
        )

        content_themes = patterns.get(
            "content_themes",
            []
        )

        research = {
            "topic": topic,
            "keywords": top_keywords[:15],
            "title_structures": title_structures[:15],
            "content_themes": content_themes[:15],
            "deep_analysis": deep_analysis[:5]
        }

        prompt = f"""
TEMA:
{topic}

INVESTIGACIÓN REALIZADA POR NEXUS:
{json.dumps(
    research,
    ensure_ascii=False,
    indent=2
)}

Tu misión es generar exactamente {count} ideas de contenido
ORIGINALES basadas en esta investigación.

REGLAS:

1. No copies títulos existentes.
2. No copies frases de los videos.
3. No inventes estadísticas.
4. No inventes resultados.
5. No dependas de plantillas fijas.
6. Detecta oportunidades, preguntas, problemas, tendencias,
   contradicciones, curiosidades y ángulos poco explotados.
7. Las ideas deben ser diferentes entre sí.
8. Deben estar relacionadas directamente con el tema.
9. Usa los patrones encontrados como señales, no como moldes.
10. Si existen análisis profundos de videos, utilízalos para
    descubrir oportunidades que no aparecen solamente en los títulos.
11. El título debe ser atractivo pero no engañoso.
12. El hook debe explicar por qué alguien debería prestar atención.
13. El concepto debe explicar qué contenido se desarrollaría.
14. Explica qué oportunidad detectó NEXUS.

RESPONDE ÚNICAMENTE CON JSON VÁLIDO.

FORMATO:

{{
  "ideas": [
    {{
      "title": "Título original",
      "hook": "Gancho",
      "concept": "Concepto del contenido",
      "opportunity": "Oportunidad detectada",
      "format": "Formato recomendado",
      "reason": "Por qué NEXUS considera interesante esta idea"
    }}
  ]
}}
"""

        raw = self._ask_ai(prompt)
        data = self._extract_json(raw)

        generated = data.get("ideas", [])

        ideas = []

        for i, item in enumerate(
            generated[:count],
            1
        ):
            ideas.append({
                "id": i,
                "title": item.get("title", ""),
                "hook": item.get("hook", ""),
                "concept": item.get("concept", ""),
                "opportunity": item.get(
                    "opportunity",
                    ""
                ),
                "format": item.get(
                    "format",
                    ""
                ),
                "reason": item.get(
                    "reason",
                    ""
                ),
                "topic": topic,
                "patterns": title_structures[:5],
                "themes": content_themes[:5],
                "signals": top_keywords[:10]
            })

        return {
            "topic": topic,
            "total_ideas": len(ideas),
            "ideas": ideas
        }



class ReasoningEngine:
    def __init__(self, ask_ai):
        self._ask_ai = ask_ai

    def reason(self, topic, research):
        if not topic or not topic.strip():
            raise ValueError("NEXUS necesita un tema.")

        prompt = f"""
TEMA:
{topic}

INVESTIGACIÓN:
{json.dumps(
    research,
    ensure_ascii=False,
    indent=2
)}

Analiza la investigación y responde ÚNICAMENTE con JSON válido.

Debes producir:

{{
  "objective": "objetivo principal detectado",
  "observations": [
    "hechos o patrones directamente observados"
  ],
  "inferences": [
    "deducciones razonables basadas en las observaciones"
  ],
  "opportunities": [
    {{
      "opportunity": "oportunidad",
      "evidence": "evidencia que la respalda",
      "confidence": 0
    }}
  ],
  "risks": [
    "riesgos o incertidumbres"
  ],
  "recommendation": "qué debería hacer NEXUS primero y por qué",
  "next_action": "acción concreta siguiente"
}}

REGLAS:
- No inventes datos.
- No presentes inferencias como hechos.
- confidence debe ser un número entre 0 y 100.
- Basa las decisiones únicamente en la investigación proporcionada.
- Sé concreto.
"""

        raw = self._ask_ai(prompt)

        if raw is None:
            return {
                "objective": topic,
                "observations": [],
                "inferences": [],
                "opportunities": [],
                "risks": ["El modelo no devolvió una respuesta válida."],
                "recommendation": "No se pudo completar el razonamiento.",
                "next_action": "Reintentar el análisis."
            }

        text = raw.strip()

        if text.startswith("```"):
            lines = text.splitlines()

            if lines and lines[0].startswith("```"):
                lines = lines[1:]

            if lines and lines[-1].strip() == "```":
                lines = lines[:-1]

            text = "\n".join(lines).strip()

        start = text.find("{")
        end = text.rfind("}")

        if start == -1 or end == -1:
            raise ValueError(
                "NEXUS Reasoning no recibió JSON válido."
            )

        return json.loads(text[start:end + 1])


    def evaluate(self, task, plan, results):
        prompt = f"""
Evalúa el resultado de una misión de NEXUS.

MISIÓN:
{task}

PLAN ORIGINAL:
{json.dumps(plan, ensure_ascii=False, indent=2)}

RESULTADOS REALES:
{json.dumps(results, ensure_ascii=False, indent=2, default=str)}

Devuelve únicamente JSON válido con esta estructura:
{{
  "objective_met": false,
  "completed_checks": [],
  "missing_checks": [],
  "problems": [],
  "next_action": "acción concreta",
  "next_tool": null,
  "final_status": "completed"
}}

Reglas:
- Compara los resultados con cada verificación del plan.
- No marques como cumplida una verificación sin evidencia.
- next_tool solo puede ser youtube, agent_reach, openhands,
  openmanus, content_factory, reasoning, opportunity_scorer,
  idea_generator o null.
- Si falta trabajo, elige una herramienta disponible adecuada.
- No afirmes que una herramienta se ejecutó.
- final_status solo puede ser completed, incomplete o blocked.
- Si no hay evidencia suficiente, usa incomplete.
"""
        raw = self._ask_ai(prompt)
        if not raw:
            raise ValueError("NEXUS no recibió una evaluación.")

        text = raw.strip()
        if text.startswith("```"):
            lines = text.splitlines()
            if lines and lines[0].startswith("```"):
                lines = lines[1:]
            if lines and lines[-1].strip() == "```":
                lines = lines[:-1]
            text = "\n".join(lines).strip()

        start = text.find("{")
        end = text.rfind("}")
        if start == -1 or end == -1:
            raise ValueError("La evaluación no contiene JSON válido.")

        result = json.loads(text[start:end + 1])
        allowed_tools = {
            "youtube", "agent_reach", "openhands", "openmanus",
            "content_factory", "reasoning", "opportunity_scorer",
            "idea_generator", None
        }
        if result.get("next_tool") not in allowed_tools:
            result["next_tool"] = None
        if result.get("final_status") not in {
            "completed", "incomplete", "blocked"
        }:
            result["final_status"] = "incomplete"
        return result



class VideoAnalyzer:
    def __init__(self, ask_ai):
        self._ask_ai = ask_ai

    def _chunks(self, text, size=12000):
        text = text.strip()

        chunks = []

        for i in range(0, len(text), size):
            chunks.append(text[i:i + size])

        return chunks


    def analyze(self, transcript, title=""):
        if not transcript or not transcript.strip():
            raise ValueError("La transcripción está vacía.")

        chunks = self._chunks(transcript)

        print(f"Transcripción dividida en {len(chunks)} bloques.")

        partial_summaries = []

        for index, chunk in enumerate(chunks, 1):

            print(
                f"Analizando bloque {index}/{len(chunks)}..."
            )

            prompt = f"""
Analiza este fragmento de una transcripción de video.

TÍTULO:
{title}

FRAGMENTO:
{chunk}

Extrae solamente información realmente presente en el fragmento.

Identifica:

1. Tema principal.
2. Puntos importantes.
3. Datos, cifras o afirmaciones relevantes.
4. Modelos, productos, herramientas o personas mencionadas.
5. Comparaciones.
6. Ejemplos.
7. Argumentos o explicaciones.
8. Conclusiones del fragmento.

Sé conciso.

No copies la transcripción.
No inventes información.
"""

            summary = self._ask_ai(prompt)

            partial_summaries.append({
                "block": index,
                "summary": summary
            })

        print("Todos los bloques fueron analizados.")
        print("Consolidando análisis completo...")

        combined = "\n\n".join(
            f"BLOQUE {item['block']}:\n{item['summary']}"
            for item in partial_summaries
        )

        final_prompt = f"""
Eres NEXUS.

Debes consolidar los análisis de todos los bloques de un video
en un único resumen completo y fácil de entender.

TÍTULO:
{title}

ANÁLISIS DE TODOS LOS BLOQUES:

{combined}

IMPORTANTE:

- Usa únicamente información presente en los análisis.
- No inventes información.
- No repitas ideas.
- No menciones los bloques.
- No menciones la transcripción.
- No hables del proceso interno de análisis.
- El resultado debe ser comprensible para una persona normal.

FORMATO DE RESPUESTA:

Explica claramente de qué trata el video.

Resume las ideas principales del video en varios párrafos claros.

 Punto importante.
 Punto importante.
 Punto importante.
 Punto importante.

Incluye cifras, modelos, productos, herramientas,
comparaciones o hechos relevantes que aparezcan.

 LO MÁS IMPORTANTE
Explica cuál es la idea central que el usuario debería recordar.

Resume las conclusiones principales del contenido.
"""

        final_summary = self._ask_ai(final_prompt)

        print("Resumen completo generado.")

        return {
            "title": title,
            "characters": len(transcript),
            "blocks_analyzed": len(chunks),
            "summary": final_summary
        }



class AgentReachBridge:
    def __init__(self, reader):
        self.reader = reader

    def read_url(self, url):
        try:
            content = self.reader(url)
            return {"success": True, "url": url, "content": content}
        except Exception as exc:
            return {"success": False, "url": url, "error": str(exc)}



MAX_AGE_DAYS = 30
YT_DLP_PATH = 'yt-dlp'

def search_youtube(query, limit=50, *, run):
    if not query or not query.strip():
        raise ValueError("La búsqueda de YouTube no puede estar vacía.")

    command = [
        YT_DLP_PATH,
        "--flat-playlist",
        "--dump-json",
        f"ytsearch{limit}:{query}"
    ]

    result = run(
        command,
        capture_output=True,
        text=True,
        timeout=120
    )

    if result.returncode != 0:
        raise RuntimeError(
            "Error buscando en YouTube:\n"
            + result.stderr[-3000:]
        )

    videos = []

    cutoff = datetime.now(timezone.utc) - timedelta(days=MAX_AGE_DAYS)

    for line in result.stdout.splitlines():
        if not line.strip():
            continue

        try:
            data = json.loads(line)

            upload_date = data.get("upload_date")

            # Filtrar videos de más de 30 días
            if upload_date:
                try:
                    published = datetime.strptime(
                        upload_date,
                        "%Y%m%d"
                    ).replace(tzinfo=timezone.utc)

                    if published < cutoff:
                        continue

                except ValueError:
                    continue

            videos.append({
                "id": data.get("id"),
                "title": data.get("title"),
                "channel": data.get("channel"),
                "duration": data.get("duration"),
                "views": data.get("view_count"),
                "upload_date": upload_date,
                "url": data.get("webpage_url")
            })

        except json.JSONDecodeError:
            continue

    return videos


def get_video_details(video_url, *, run):
    if not video_url or not video_url.strip():
        raise ValueError("La URL del video no puede estar vacía.")

    command = [
        YT_DLP_PATH,
        "--dump-single-json",
        "--skip-download",
        video_url
    ]

    result = run(
        command,
        capture_output=True,
        text=True,
        timeout=120
    )

    if result.returncode != 0:
        raise RuntimeError(
            "Error obteniendo metadatos del video:\n"
            + result.stderr[-3000:]
        )

    data = json.loads(result.stdout)

    return {
        "id": data.get("id"),
        "title": data.get("title"),
        "channel": data.get("channel"),
        "duration": data.get("duration"),
        "views": data.get("view_count"),
        "upload_date": data.get("upload_date"),
        "timestamp": data.get("timestamp"),
        "description": data.get("description"),
        "url": data.get("webpage_url")
    }


def get_transcript(video_url, *, run):
    if not video_url or not video_url.strip():
        raise ValueError("La URL del video no puede estar vacía.")

    with tempfile.TemporaryDirectory() as tmp:
        output = Path(tmp) / "sub"

        command = [
            "yt-dlp",
            "--skip-download",
            "--write-auto-subs",
            "--write-subs",
            "--sub-langs", "es,es-419,en",
            "--sub-format", "vtt",
            "-o", str(output),
            video_url
        ]

        result = run(
            command,
            capture_output=True,
            text=True,
            timeout=120
        )

        files = list(Path(tmp).glob("sub*.vtt"))

        if not files:
            return {
                "success": False,
                "video_url": video_url,
                "transcript": "",
                "message": "No se encontraron subtítulos disponibles."
            }

        text_lines = []

        for file in files:
            content = file.read_text(
                encoding="utf-8",
                errors="ignore"
            )

            for line in content.splitlines():
                line = line.strip()

                if not line:
                    continue

                if "-->" in line:
                    continue

                if line.startswith("WEBVTT"):
                    continue

                if line.startswith("NOTE"):
                    continue

                # Eliminar etiquetas VTT
                line = line.replace("<c>", "")
                line = line.replace("</c>", "")

                if line not in text_lines:
                    text_lines.append(line)

            break

        transcript = " ".join(text_lines)

        return {
            "success": bool(transcript),
            "video_url": video_url,
            "transcript": transcript,
            "characters": len(transcript),
            "message": "Transcripción obtenida correctamente."
        }

