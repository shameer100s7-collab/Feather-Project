"""Extra API routes: history, phrasebook, settings, stats.

Add to server.py (after `app = FastAPI(...)`):

    from extras_routes import router as extras_router
    from services.store import init_db
    init_db()
    app.include_router(extras_router)
"""
from __future__ import annotations

import csv
import io

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from services import store

router = APIRouter(prefix="/api")


class HistoryIn(BaseModel):
    src_lang: str = Field(min_length=1, max_length=16)
    tgt_lang: str = Field(min_length=1, max_length=16)
    src_text: str = Field(min_length=1, max_length=5000)
    tgt_text: str = Field(min_length=1, max_length=5000)
    latency_ms: int | None = None


class PhraseIn(BaseModel):
    category: str = Field(default="General", max_length=40)
    src_lang: str
    tgt_lang: str
    src_text: str = Field(min_length=1, max_length=500)
    tgt_text: str = Field(min_length=1, max_length=500)


# ------------------------------------------------------------------ history
@router.get("/history")
def history_list(q: str = "", favorites: bool = False,
                 limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0)):
    return store.list_history(q, favorites, limit, offset)


@router.post("/history", status_code=201)
def history_add(item: HistoryIn):
    if not store.get_settings()["save_history"]:
        return {"saved": False}          # privacy mode: silently skip
    return {"saved": True, "id": store.add_history(**item.model_dump())}


@router.post("/history/{item_id}/favorite")
def history_favorite(item_id: int):
    row = store.toggle_favorite(item_id)
    if not row:
        raise HTTPException(404, "Not found")
    return row


@router.post("/history/{item_id}/to-phrasebook")
def history_to_phrasebook(item_id: int, category: str = "General"):
    row = store.get_history_item(item_id)
    if not row:
        raise HTTPException(404, "Not found")
    return store.add_phrase(category, row["src_lang"], row["tgt_lang"],
                            row["src_text"], row["tgt_text"])


@router.delete("/history/{item_id}")
def history_delete_one(item_id: int):
    if not store.delete_history(item_id):
        raise HTTPException(404, "Not found")
    return {"deleted": 1}


@router.delete("/history")
def history_clear(keep_favorites: bool = True):
    return {"deleted": store.delete_history(None, keep_favorites)}


@router.get("/history/export.csv")
def history_export():
    rows = store.list_history(limit=200, offset=0)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["time", "from", "to", "you_said", "translation", "latency_ms", "favorite"])
    for r in rows:
        w.writerow([r["ts"], r["src_lang"], r["tgt_lang"], r["src_text"],
                    r["tgt_text"], r["latency_ms"], r["favorite"]])
    buf.seek(0)
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": "attachment; filename=feather_history.csv"})


@router.get("/stats")
def stats():
    return store.stats()


# --------------------------------------------------------------- phrasebook
@router.get("/phrases")
def phrases_list(category: str | None = None):
    return {"categories": store.phrase_categories(), "items": store.list_phrases(category)}


@router.post("/phrases", status_code=201)
def phrases_add(p: PhraseIn):
    return store.add_phrase(**p.model_dump())


@router.post("/phrases/{phrase_id}/use")
def phrases_use(phrase_id: int):
    row = store.use_phrase(phrase_id)
    if not row:
        raise HTTPException(404, "Not found")
    return row


@router.delete("/phrases/{phrase_id}")
def phrases_delete(phrase_id: int):
    if not store.delete_phrase(phrase_id):
        raise HTTPException(404, "Not found")
    return {"deleted": 1}


# ----------------------------------------------------------------- settings
@router.get("/settings")
def settings_get():
    return store.get_settings()


@router.put("/settings")
def settings_put(patch: dict):
    return store.update_settings(patch)


@router.delete("/settings")
def settings_reset():
    return store.reset_settings()