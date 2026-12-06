from fastapi import FastAPI, APIRouter, HTTPException, Query
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
import os
import logging
from pathlib import Path
from pydantic import BaseModel, Field
from typing import Any, List, Optional
import uuid
from datetime import datetime, timezone, timedelta
import re
import asyncio


ROOT_DIR = Path(__file__).parent
import json

# Load environment variables
load_dotenv(ROOT_DIR / '.env')

# MongoDB connection

mongo_url = os.getenv('MONGO_URL') or os.getenv('MONGO_URI')
if not mongo_url:
    raise RuntimeError('MONGO_URL ou MONGO_URI não definida')

db_name = os.getenv('DB_NAME', 'comic_dictionary')

client = AsyncIOMotorClient(mongo_url)
db = client[db_name]


# Create the main app without a prefix
app = FastAPI(title="English-Portuguese Dictionary API", version="1.0.0")

# Create a router with the /api prefix
api_router = APIRouter(prefix="/api")


# Define Models
class HistoryEntry(BaseModel):
    timestamp: datetime
    field: Optional[str] = None
    old_value: Optional[str] = None
    new_value: Optional[str] = None
    author: Optional[str] = None
    old_raw: Optional[Any] = None   # só para 'identities' (permite restaurar)
    new_raw: Optional[Any] = None
    action: str  # 'created', 'updated', 'deleted', 'restored'

class Identity(BaseModel):
    name: str
    version: Optional[str] = None
    current: bool = False
    definition: Optional[str] = None

class DictionaryEntry(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    english_term: str
    portuguese_translation: str
    category: Optional[str] = None
    publisher: Optional[str] = None  # Editora (Marvel, DC, etc.)
    comic_universe: Optional[str] = None  # Universo (MCU, DC Universe, etc.)
    secret_identity: Optional[str] = None  # Identidade secreta/versão (ex: "Hank Pym", "Scott Lang")
    character_version: Optional[str] = None  # Versão do personagem (ex: "Primeira encarnação", "Versão Ultimate")
    identities: Optional[List[Identity]] = None
    definition: Optional[str] = None
    examples: Optional[str] = None
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    history: List[HistoryEntry] = Field(default_factory=list)
    version: int = Field(default=1)

class DictionaryEntryCreate(BaseModel):
    english_term: str
    portuguese_translation: str
    category: Optional[str] = None
    publisher: Optional[str] = None
    comic_universe: Optional[str] = None
    secret_identity: Optional[str] = None
    character_version: Optional[str] = None
    identities: Optional[List[Identity]] = None
    definition: Optional[str] = None
    examples: Optional[str] = None
    author: Optional[str] = None

class DictionaryEntryUpdate(BaseModel):
    english_term: Optional[str] = None
    portuguese_translation: Optional[str] = None
    category: Optional[str] = None
    publisher: Optional[str] = None
    comic_universe: Optional[str] = None
    secret_identity: Optional[str] = None
    character_version: Optional[str] = None
    identities: Optional[List[Identity]] = None
    definition: Optional[str] = None
    examples: Optional[str] = None
    author: Optional[str] = None

class HistoryResponse(BaseModel):
    entry_id: str
    english_term: str
    history: List[HistoryEntry]

class SearchResponse(BaseModel):
    entries: List[DictionaryEntry]
    total: int
    page: int
    per_page: int

# Helper functions
def clean_author(a):
    return a.strip()[:60] or None if isinstance(a, str) else None

def create_history_entry(action: str, field: str = None, old_value: str = None, new_value: str = None, author: str = None, raw=None):
    """Create a history entry for tracking changes (raw=(antigo, novo) guarda o valor estruturado das identidades)"""
    h = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "field": field,
        "old_value": old_value,
        "new_value": new_value,
        "action": action
    }
    if author:
        h["author"] = author
    if raw is not None:
        h["old_raw"], h["new_raw"] = raw
    return h

def prepare_for_mongo(data):
    """Prepare data for MongoDB storage"""
    if isinstance(data.get('created_at'), datetime):
        data['created_at'] = data['created_at'].isoformat()
    if isinstance(data.get('updated_at'), datetime):
        data['updated_at'] = data['updated_at'].isoformat()
    return data

def parse_from_mongo(item):
    """Parse data retrieved from MongoDB"""
    if isinstance(item.get('created_at'), str):
        item['created_at'] = datetime.fromisoformat(item['created_at'])
    if isinstance(item.get('updated_at'), str):
        item['updated_at'] = datetime.fromisoformat(item['updated_at'])
    return item

ND = {"is_deleted": {"$ne": True}}
COLLATION = {"locale": "pt", "strength": 2}
DC_RE = r"(^|\W)(dc|vertigo|wildstorm)"

async def find_duplicate(d, exclude_id=None):
    """Mesmo termo só é duplicado se editora, universo, identidade e versão também forem iguais."""
    q = {**ND, "english_term": {"$regex": f"^{re.escape(d['english_term'].strip())}$", "$options": "i"}}
    for k in ("publisher", "comic_universe", "secret_identity", "character_version"):
        v = (d.get(k) or "").strip()
        q[k] = {"$regex": f"^{re.escape(v)}$", "$options": "i"} if v else {"$in": [None, ""]}
    if exclude_id:
        ids = [exclude_id] if isinstance(exclude_id, str) else list(exclude_id)
        q["id"] = {"$nin": ids}
    return await db.dictionary_entries.find_one(q)

DUP_MSG = "Já existe um termo '{}' com a mesma editora, universo, identidade e versão. Para criar outra versão, diferencie a identidade secreta ou a versão do personagem."

ALLOWED_PUBLISHERS = ["Marvel", "DC", "Image", "Boom Studios", "Dark Horse", "Outros"]
ALLOWED_CATEGORIES = ["Personagens", "Lugares", "Itens e Equipamentos", "Grupos e Organizações", "Poderes e Habilidades",
                      "Espécies e Criaturas", "Tecnologia e Ciência", "Eventos e Fenômenos", "Conceitos e Terminologia", "Documentos e Idiomas"]

def check_fixed(d, existing=None):
    """Editora e categoria só aceitam as listas fixas. Valores antigos já gravados continuam editáveis até serem reorganizados."""
    for field, allowed, label in (("publisher", ALLOWED_PUBLISHERS, "Editora"), ("category", ALLOWED_CATEGORIES, "Categoria")):
        v = d.get(field)
        if v and v not in allowed and (existing is None or existing.get(field) != v):
            raise HTTPException(status_code=400, detail=f"{label} inválida: '{v}'. Escolha uma das opções da lista.")

def clean_identities(lst):
    """Remove linhas vazias e garante no máximo UMA identidade marcada como atual."""
    out, seen = [], False
    for i in lst or []:
        name = (i.get("name") or "").strip()
        if not name:
            continue
        cur = bool(i.get("current")) and not seen
        seen = seen or cur
        out.append({"name": name, "version": (i.get("version") or "").strip() or None, "current": cur,
                    "definition": (i.get("definition") or "").strip() or None})
    return out or None

def fmt_value(field, v):
    if v is None:
        return None
    if field == "identities":
        return " | ".join(("★ " if i.get("current") else "") + i["name"] + (f" → {i['version']}" if i.get("version") else "") + (f" — {i['definition'][:80]}" if i.get("definition") else "") for i in v)
    return str(v)

class RemapRequest(BaseModel):
    field: str
    old: Optional[str] = None
    new: str

# Dictionary routes
@api_router.get("/")
async def root():
    return {"message": "English-Portuguese Dictionary API", "version": "1.0.0"}

@api_router.post("/dictionary", response_model=DictionaryEntry)
async def create_entry(entry: DictionaryEntryCreate):
    """Create a new dictionary entry"""
    try:
        entry_dict = entry.dict()
        author = clean_author(entry_dict.pop("author", None))
        check_fixed(entry_dict)
        entry_dict["identities"] = clean_identities(entry_dict.get("identities"))
        if entry_dict["identities"]:
            entry_dict["secret_identity"] = " / ".join(i["name"] for i in entry_dict["identities"])

        # Add initial history and version
        entry_dict["history"] = [create_history_entry("created", author=author)]
        entry_dict["version"] = 1
        
        entry_obj = DictionaryEntry(**entry_dict)
        entry_data = prepare_for_mongo(entry_obj.dict())
        
        if await find_duplicate(entry_dict):
            raise HTTPException(status_code=400, detail=DUP_MSG.format(entry.english_term))
        
        result = await db.dictionary_entries.insert_one(entry_data)
        return entry_obj
    except Exception as e:
        if isinstance(e, HTTPException):
            raise e
        raise HTTPException(status_code=500, detail=str(e))

class MergeIgnoreReq(BaseModel):
    key: str

@api_router.get("/merge-ignores")
async def list_merge_ignores():
    """Sugestões de mesclagem que a equipe marcou como 'não é duplicado'."""
    rows = await db.merge_ignores.find({}, {"_id": 0}).to_list(length=None)
    return [r["key"] for r in rows]

@api_router.post("/merge-ignores")
async def add_merge_ignore(req: MergeIgnoreReq):
    key = req.key.strip()[:3000]
    if not key:
        raise HTTPException(status_code=400, detail="Chave vazia")
    await db.merge_ignores.update_one({"key": key}, {"$set": {"key": key, "ignored_at": datetime.now(timezone.utc).isoformat()}}, upsert=True)
    return {"ok": True}

@api_router.delete("/merge-ignores")
async def remove_merge_ignore(key: str = Query(...)):
    await db.merge_ignores.delete_one({"key": key})
    return {"ok": True}

@api_router.get("/dictionary/backup")
async def backup_dictionary():
    """Backup completo (termos ativos, com histórico) para download."""
    rows = await db.dictionary_entries.find(ND, {"_id": 0}).collation(COLLATION).sort("english_term", 1).to_list(length=None)
    return {"exported_at": datetime.now(timezone.utc).isoformat(), "count": len(rows), "entries": rows}

@api_router.get("/dictionary/trash")
async def list_trash():
    """Termos excluídos (inclui os absorvidos em mesclagens), mais recentes primeiro."""
    return await db.dictionary_entries.find({"is_deleted": True}, {"_id": 0, "history": 0}).sort("deleted_at", -1).limit(200).to_list(length=200)

@api_router.post("/dictionary/{entry_id}/restore")
async def restore_entry(entry_id: str, author: Optional[str] = Query(None)):
    """Tira um termo da lixeira."""
    doc = await db.dictionary_entries.find_one({"id": entry_id, "is_deleted": True})
    if not doc:
        raise HTTPException(status_code=404, detail="Esse termo não está na lixeira")
    if await find_duplicate(doc, exclude_id=entry_id):
        raise HTTPException(status_code=400, detail="Já existe um termo ativo igual a este. Mescle ou altere o ativo antes de restaurar.")
    await db.dictionary_entries.update_one(
        {"id": entry_id},
        {"$set": {"is_deleted": False, "updated_at": datetime.now(timezone.utc).isoformat()},
         "$unset": {"deleted_at": ""}, "$inc": {"version": 1},
         "$push": {"history": create_history_entry("restored", author=clean_author(author))}})
    return {"message": "Termo restaurado"}

@api_router.post("/dictionary/remap")
async def remap_values(req: RemapRequest):
    """Troca em lote um valor antigo de editora/categoria por um valor da lista fixa (registra no histórico)."""
    allowed = {"publisher": ALLOWED_PUBLISHERS, "category": ALLOWED_CATEGORIES}
    if req.field not in allowed or req.new not in allowed[req.field]:
        raise HTTPException(status_code=400, detail="Campo ou valor inválido")
    match = req.old if req.old else {"$in": [None, ""]}
    res = await db.dictionary_entries.update_many(
        {**ND, req.field: match},
        {"$set": {req.field: req.new, "updated_at": datetime.now(timezone.utc).isoformat()},
         "$inc": {"version": 1},
         "$push": {"history": create_history_entry("updated", field=req.field, old_value=req.old or None, new_value=req.new, author="Organizar (em lote)")}})
    return {"updated": res.modified_count}

async def _group_count(field, key):
    pipe = [{"$match": {**ND, field: {"$nin": [None, ""]}}},
            {"$group": {"_id": f"${field}", "count": {"$sum": 1}}}, {"$sort": {"_id": 1}}]
    rows = await db.dictionary_entries.aggregate(pipe).to_list(length=None)
    return [{key: r["_id"], "count": r["count"]} for r in rows]

# IMPORTANTE: rotas /stats/* ficam ANTES de /dictionary/{entry_id}, senão são capturadas por ele (404)
@api_router.get("/dictionary/stats/publishers")
async def get_publishers():
    return await _group_count("publisher", "publisher")

@api_router.get("/dictionary/stats/categories")
async def get_categories_stats():
    return await _group_count("category", "category")

@api_router.get("/dictionary/stats/comic-universes")
async def get_comic_universes():
    return await _group_count("comic_universe", "universe")

@api_router.get("/dictionary/stats/letters")
async def get_letters():
    pipe = [{"$match": ND}, {"$project": {"l": {"$toUpper": {"$substrCP": ["$english_term", 0, 1]}}}},
            {"$group": {"_id": "$l", "count": {"$sum": 1}}}]
    out = {}
    for r in await db.dictionary_entries.aggregate(pipe).to_list(length=None):
        k = r["_id"] if re.fullmatch(r"[A-Z]", r["_id"] or "") else "#"
        out[k] = out.get(k, 0) + r["count"]
    return [{"letter": k, "count": out[k]} for k in sorted(out)]

@api_router.get("/dictionary/stats/overview")
async def get_stats():
    week_ago = (datetime.now(timezone.utc) - timedelta(days=7)).isoformat()
    return {
        "total_entries": await db.dictionary_entries.count_documents(ND),
        "total_categories": len(await _group_count("category", "category")),
        "recent_entries": await db.dictionary_entries.count_documents({**ND, "created_at": {"$gte": week_ago}}),
    }

@api_router.get("/dictionary/stats/meta")
async def get_meta():
    """Uma única chamada para estatísticas, categorias, letras e universos (menos requisições no plano free)."""
    stats, cats, letters, unis = await asyncio.gather(get_stats(), get_categories_stats(), get_letters(), get_comic_universes())
    return {"stats": stats, "cats": cats, "letters": letters, "universes": [u["universe"] for u in unis]}

@api_router.get("/dictionary/search", response_model=SearchResponse)
async def search_entries(
    q: Optional[str] = Query(None, description="Search term"),
    category: Optional[str] = Query(None, description="Filter by category"),
    publisher: Optional[str] = Query(None, description="Filter by publisher/editora"),
    group: Optional[str] = Query(None, description="dc | marvel | others"),
    letter: Optional[str] = Query(None, description="Primeira letra (A-Z ou #)"),
    page: int = Query(1, ge=1, description="Page number"),
    per_page: int = Query(20, ge=1, le=100, description="Items per page")
):
    """Search dictionary entries"""
    try:
        # Build search query
        search_query = dict(ND)
        
        if q:
            # Search in both English term and Portuguese translation
            search_pattern = {"$regex": re.escape(q), "$options": "i"}
            search_query["$or"] = [
                {"english_term": search_pattern},
                {"portuguese_translation": search_pattern},
                {"secret_identity": search_pattern}
            ]
        
        if category:
            search_query["category"] = {"$regex": re.escape(category), "$options": "i"}
            
        if publisher:
            search_query["publisher"] = {"$regex": re.escape(publisher), "$options": "i"}
        
        if group == "dc":
            search_query["publisher"] = {"$regex": DC_RE, "$options": "i"}
        elif group == "marvel":
            search_query["publisher"] = {"$regex": "marvel", "$options": "i"}
        elif group == "others":
            search_query["$nor"] = [{"publisher": {"$regex": DC_RE + "|marvel", "$options": "i"}}]
        if letter:
            rx = "^[^A-Za-z]" if letter == "#" else "^" + re.escape(letter[:1])
            search_query["english_term"] = {"$regex": rx, "$options": "i"}

        # Get total count
        total = await db.dictionary_entries.count_documents(search_query)
        
        # Get paginated results
        skip = (page - 1) * per_page
        cursor = db.dictionary_entries.find(search_query).collation(COLLATION).sort("english_term", 1).skip(skip).limit(per_page)
        entries_data = await cursor.to_list(length=per_page)
        
        # Parse entries
        entries = []
        for entry_data in entries_data:
            parsed_entry = parse_from_mongo(entry_data)
            entries.append(DictionaryEntry(**parsed_entry))
        
        return SearchResponse(
            entries=entries,
            total=total,
            page=page,
            per_page=per_page
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@api_router.get("/dictionary", response_model=List[DictionaryEntry])
async def get_all_entries(limit: int = Query(100, ge=1, le=1000)):
    """Get all dictionary entries"""
    try:
        cursor = db.dictionary_entries.find(ND).collation(COLLATION).sort("english_term", 1).limit(limit)
        entries_data = await cursor.to_list(length=limit)
        
        entries = []
        for entry_data in entries_data:
            parsed_entry = parse_from_mongo(entry_data)
            entries.append(DictionaryEntry(**parsed_entry))
        
        return entries
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@api_router.get("/dictionary/{entry_id}", response_model=DictionaryEntry)
async def get_entry(entry_id: str):
    """Get a specific dictionary entry by ID"""
    try:
        entry_data = await db.dictionary_entries.find_one({"id": entry_id})
        if not entry_data:
            raise HTTPException(status_code=404, detail="Entry not found")
        
        parsed_entry = parse_from_mongo(entry_data)
        return DictionaryEntry(**parsed_entry)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@api_router.put("/dictionary/{entry_id}", response_model=DictionaryEntry)
async def update_entry(entry_id: str, entry_update: DictionaryEntryUpdate, ignore: Optional[str] = Query(None)):
    """Update a dictionary entry with history tracking"""
    try:
        # Check if entry exists
        existing_entry = await db.dictionary_entries.find_one({"id": entry_id})
        if not existing_entry:
            raise HTTPException(status_code=404, detail="Entry not found")
        
        # Prepare update data and track changes
        update_data = entry_update.dict(exclude_unset=True)
        author = clean_author(update_data.pop("author", None))
        check_fixed(update_data, existing_entry)
        if "identities" in update_data:
            update_data["identities"] = clean_identities(update_data["identities"])
            update_data["secret_identity"] = " / ".join(i["name"] for i in update_data["identities"] or []) or None
        for req in ("english_term", "portuguese_translation"):
            if req in update_data and not (update_data[req] or "").strip():
                raise HTTPException(status_code=400, detail="Termo em inglês e tradução não podem ficar vazios")
        merged = {**existing_entry, **update_data}
        # 'ignore' = ids dos termos que estão sendo absorvidos numa mesclagem (ainda ativos neste momento)
        skip = [entry_id] + ([i for i in ignore.split(",") if i][:50] if isinstance(ignore, str) else [])
        if await find_duplicate(merged, exclude_id=skip):
            raise HTTPException(status_code=400, detail=DUP_MSG.format(merged["english_term"]))
        history_entries = []
        
        if update_data:
            # Track changes in history
            for field, new_value in update_data.items():
                old_value = existing_entry.get(field)
                if old_value != new_value:
                    history_entries.append(create_history_entry(
                        action="updated",
                        field=field,
                        old_value=fmt_value(field, old_value),
                        new_value=fmt_value(field, new_value),
                        author=author,
                        raw=(old_value, new_value) if field == "identities" else None
                    ))
            
            # Update timestamp and version
            update_data["updated_at"] = datetime.now(timezone.utc).isoformat()
            update_data["version"] = existing_entry.get("version", 1) + 1
            
            # Add new history entries
            current_history = existing_entry.get("history", [])
            update_data["history"] = current_history + history_entries
            
            # Update in database
            await db.dictionary_entries.update_one(
                {"id": entry_id},
                {"$set": update_data}
            )
        
        # Get updated entry
        updated_entry_data = await db.dictionary_entries.find_one({"id": entry_id})
        parsed_entry = parse_from_mongo(updated_entry_data)
        return DictionaryEntry(**parsed_entry)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@api_router.get("/dictionary/{entry_id}/history")
async def get_entry_history(entry_id: str):
    """Get the edit history of a dictionary entry"""
    try:
        entry_data = await db.dictionary_entries.find_one({"id": entry_id})
        if not entry_data:
            raise HTTPException(status_code=404, detail="Entry not found")
        
        return {
            "entry_id": entry_id,
            "english_term": entry_data.get("english_term"),
            "version": entry_data.get("version", 1),
            "history": entry_data.get("history", [])
        }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@api_router.delete("/dictionary/{entry_id}")
async def delete_entry(entry_id: str, author: Optional[str] = Query(None)):
    """Delete a dictionary entry"""
    try:
        # Add deletion to history before deleting
        existing_entry = await db.dictionary_entries.find_one({"id": entry_id})
        if not existing_entry:
            raise HTTPException(status_code=404, detail="Entry not found")
        
        # Update with deletion history
        deletion_history = create_history_entry("deleted", author=clean_author(author))
        current_history = existing_entry.get("history", [])
        
        await db.dictionary_entries.update_one(
            {"id": entry_id},
            {"$set": {
                "history": current_history + [deletion_history],
                "deleted_at": datetime.now(timezone.utc).isoformat(),
                "is_deleted": True
            }}
        )
        
        return {"message": "Entry marked as deleted successfully"}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

# Include the router in the main app
app.include_router(api_router)

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=os.environ.get('CORS_ORIGINS', '*').split(','),
    allow_methods=["*"],
    allow_headers=["*"],
)

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

@app.on_event("shutdown")
async def shutdown_db_client():
    client.close()
