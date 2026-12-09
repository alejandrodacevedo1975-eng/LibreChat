import re
from collections import Counter


class ContentPatternAnalyzer:

    def analyze(self, videos):
        if not videos:
            return {
                "total_videos": 0,
                "patterns": {},
                "top_keywords": [],
                "title_structures": [],
                "opportunities": []
            }

        titles = [
            (v.get("title") or "").strip()
            for v in videos
        ]

        keywords = self.extract_keywords(titles)
        structures = self.detect_title_structures(titles)
        patterns = self.detect_patterns(titles, structures)
        opportunities = self.detect_opportunities(patterns, keywords)

        return {
            "total_videos": len(videos),
            "patterns": patterns,
            "top_keywords": keywords[:20],
            "title_structures": structures,
            "opportunities": opportunities
        }

    def extract_keywords(self, titles):
        stopwords = {
            "de", "la", "el", "en", "y", "a", "los", "las",
            "un", "una", "por", "para", "con", "del", "que",
            "como", "cómo", "es", "lo", "se", "ya", "más",
            "su", "al", "todo", "esta", "este", "muy"
        }

        words = []

        for title in titles:
            clean = re.sub(
                r"[^a-zA-ZáéíóúÁÉÍÓÚñÑ0-9 ]",
                " ",
                title.lower()
            )

            for word in clean.split():
                if len(word) >= 3 and word not in stopwords:
                    words.append(word)

        counter = Counter(words)

        return [
            {
                "keyword": word,
                "frequency": count
            }
            for word, count in counter.most_common()
        ]

    def detect_title_structures(self, titles):
        structures = []

        for title in titles:
            lower = title.lower().strip()
            words = lower.split()

            # Detectar listas reales al comienzo del título.
            # Ejemplos:
            # 5 perfumes...
            # Top 10 perfumes...
            # Los 7 mejores...
            # Las 10 mejores...
            is_list = False

            if words:
                first = words[0]

                if first.isdigit():
                    is_list = True

                elif first == "top" and len(words) > 1:
                    if words[1].isdigit():
                        is_list = True

                elif first in ("los", "las") and len(words) > 1:
                    if words[1].isdigit():
                        is_list = True

            if is_list:
                structure = "LISTA_NUMERADA"

            elif any(x in lower for x in [
                "mejor", "mejores", "top",
                "favoritos", "elegantes", "recomendados"
            ]):
                structure = "RANKING"

            elif any(x in lower for x in [
                "económico", "económicos", "barato",
                "baratos", "precio", "cuesta"
            ]):
                structure = "PRECIO_BENEFICIO"

            elif any(x in lower for x in [
                "cómo", "como", "tutorial", "paso a paso"
            ]):
                structure = "COMO_HACER"

            elif any(x in lower for x in [
                "qué es", "que es", "explicado", "explicados",
                "tipos", "guía"
            ]):
                structure = "EXPLICACION"

            elif any(x in lower for x in [
                "para todo", "todo en uno",
                "cualquier ocasión", "ocasiones"
            ]):
                structure = "VERSATILIDAD"

            elif any(x in lower for x in [
                "error", "errores", "no hagas", "evita"
            ]):
                structure = "ERRORES"

            elif any(x in lower for x in [
                "secretos", "secreto", "nadie", "pocos conocen"
            ]):
                structure = "CURIOSIDAD"

            else:
                structure = "OTRA"

            structures.append({
                "title": title,
                "structure": structure
            })

        return structures

    def detect_patterns(self, titles, structures):
        structure_counter = Counter(
            item["structure"]
            for item in structures
        )

        keyword_counter = Counter()

        for title in titles:
            lower = title.lower()

            categories = {
                "masculinidad": [
                    "masculino", "masculinos", "hombre", "hombres",
                    "huele a hombre"
                ],
                "precio": [
                    "económico", "económicos", "barato", "baratos",
                    "precio", "cuesta"
                ],
                "elegancia": [
                    "elegante", "elegantes", "lujo", "sofisticado"
                ],
                "versatilidad": [
                    "para todo", "todo en uno", "ocasión", "ocasiones"
                ],
                "cantidad": [
                    "perfumes", "tipos", "mejores"
                ]
            }

            for category, terms in categories.items():
                if any(term in lower for term in terms):
                    keyword_counter[category] += 1

        return {
            "title_structures": [
                {
                    "structure": name,
                    "frequency": count
                }
                for name, count in structure_counter.most_common()
            ],
            "content_themes": [
                {
                    "theme": name,
                    "frequency": count
                }
                for name, count in keyword_counter.most_common()
            ]
        }

    def detect_opportunities(self, patterns, keywords):
        opportunities = []

        structures = patterns.get("title_structures", [])
        themes = patterns.get("content_themes", [])

        for item in structures:
            if item["frequency"] >= 2:
                opportunities.append({
                    "type": "structure",
                    "value": item["structure"],
                    "frequency": item["frequency"],
                    "reason": "Estructura repetida en contenido con potencial."
                })

        for item in themes:
            if item["frequency"] >= 2:
                opportunities.append({
                    "type": "theme",
                    "value": item["theme"],
                    "frequency": item["frequency"],
                    "reason": "Tema recurrente detectado."
                })

        return opportunities
