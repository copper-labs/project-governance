"""Produce vectors for the synthetic replay from a pinned local model snapshot."""
import argparse
import json
from pathlib import Path

from PIL import Image
from sentence_transformers import SentenceTransformer

ROOT = Path(__file__).resolve().parent


def rows(name):
    return [json.loads(s) for s in (ROOT / name).read_text().splitlines()]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-dir", type=Path, required=True)
    parser.add_argument("--revision", required=True)
    parser.add_argument("--encoder", choices=["gemma", "e5"], required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--device", default="cpu")
    args = parser.parse_args()
    model = SentenceTransformer(str(args.model_dir.resolve()), device=args.device, local_files_only=True)
    queries = rows("queries.jsonl")
    lessons = rows("lessons.jsonl")
    args.output_dir.mkdir(exist_ok=True, parents=True)
    gemma = args.encoder == "gemma"

    def embed_text(records, texts, prompt, prefix):
        options = {"prompt_name": prompt} if gemma else {"prompt": prefix}
        values = model.encode(texts, batch_size=4, normalize_embeddings=True, show_progress_bar=False, **options)
        return {r["id"]: v.tolist() for r, v in zip(records, values, strict=True)}

    text_queries = embed_text(queries, [q["text"] for q in queries], "SearchQuery", "query: ")
    text_docs = embed_text(lessons, [d["symptom"] + " " + d["diagnostic"] for d in lessons], "Document", "passage: ")
    docs = {key: [v] for key, v in text_docs.items()}

    def save(mode, query_vectors):
        profile = f"{args.encoder}@{args.revision}/{mode}"
        result = {"profile": profile, "dimension": len(next(iter(query_vectors.values()))),
                  "queries": query_vectors, "documents": docs}
        (args.output_dir / f"{args.encoder}-{mode}.json").write_text(json.dumps(result) + "\n")

    save("text", text_queries)
    if not gemma:
        return
    for lesson in lessons:
        if "image" in lesson:
            with Image.open(ROOT / lesson["image"]) as im:
                image_vector = model.encode(im.convert("RGB"), normalize_embeddings=True)
            docs[lesson["id"]].append(image_vector.tolist())
    save("text-to-mixed", text_queries)
    image_queries = dict(text_queries)
    for query in queries:
        if "image" in query:
            value = {"text": model.prompts["SearchQuery"] + query["text"] + " <|image|>",
                     "image": str(ROOT / query["image"])}
            image_queries[query["id"]] = model.encode(value, normalize_embeddings=True).tolist()
    save("text-image-to-mixed", image_queries)


if __name__ == "__main__":
    main()
