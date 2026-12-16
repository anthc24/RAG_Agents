# AGENTS.md — Aplicación Interactiva y Visual de RAG

Este documento define la visión, el flujo de experiencia de usuario, los parámetros recomendados, los conceptos arquitectónicos y los lineamientos flexibles para diseñar, profundizar y construir una **aplicación interactiva de RAG (Retrieval-Augmented Generation)**.

> **Nota para modelos de IA y agentes colaboradores:**  
> Este documento está diseñado intencionalmente como una **especificación abierta y extensible**, no como una receta rígida. Las decisiones de stack, librerías visuales, estructura de carpetas y ampliaciones quedan abiertas a tu criterio técnico siempre que respetes el **flujo central del producto** y los **principios de diseño**. Siéntete libre de profundizar, proponer mejoras arquitectónicas y expandir las capacidades del sistema.

---

## 1. Visión del Producto (La Línea Principal)

Construir una aplicación web interactiva, educativa y funcional donde cualquier usuario pueda **entender y operar un sistema RAG de principio a fin** a través de 4 etapas claras y visuales:

1. **Subida y configuración de ingesta**: El usuario carga uno o varios documentos y ajusta los parámetros clave de procesamiento (tamaño de fragmento, solapamiento, estrategia de corte, modelo de embeddings, etc.).
2. **Visualización animada de Ingesta → Embeddings → Base Vectorial**: El usuario observa en tiempo real, mediante una animación respaldada por datos reales, cómo el documento se divide en fragmentos (*chunks*), se transforma en vectores numéricos (*embeddings*) y viaja hasta almacenarse de forma persistente en una base de datos vectorial.
3. **Selección de modelo gratuito**: Una vez guardados los vectores, el usuario elige el **modelo de lenguaje gratuito** que desea usar (modelos locales o proveedores cloud con capa gratuita).
4. **Consulta RAG interactiva**: El usuario realiza preguntas sobre sus documentos y recibe respuestas fundamentadas con las fuentes recuperadas (con opción de visualizar también cómo la consulta busca los vectores más cercanos).

### Principios Guía
- **Claridad visual con datos reales**: La animación no debe ser puramente decorativa; debe reflejar los eventos, fragmentos, dimensiones vectoriales y persistencia reales del pipeline.
- **Accesibilidad primero (Coste cero)**: La aplicación debe poder ejecutarse y probarse usando modelos gratuitos (locales o APIs con *free tier*), sin requerir suscripciones de pago.
- **Modularidad y cero lock-in**: Parsers, chunkers, modelos de embeddings, bases vectoriales y LLMs deben ser intercambiables mediante interfaces simples.
- **Flexibilidad para expandir**: Mantener la base limpia para permitir evolucionar hacia búsqueda híbrida, reranking, mapas 2D/3D de embeddings, agentes RAG o evaluaciones automáticas.

---

## 2. Flujo de Usuario y Experiencia (User Journey)

```text
[1. SUBIR Y CONFIGURAR]
  Cargar archivo(s) + elegir parámetros de ingesta (con presets recomendados)
        │
        ▼
[2. ANIMACIÓN DEL PIPELINE EN VIVO]
  Documento ──► Limpieza/Parsing ──► División en Chunks ──► Conversión a Embeddings ──► Guardado en DB Vectorial
  (El usuario ve cada paso animarse con vista previa real e inspección de chunks/vectores)
        │
        ▼
[3. ELEGIR MODELO GRATUITO]
  Selector de LLM gratuito (Local: Ollama/LM Studio/WebLLM | Cloud Free Tier: Gemini, Groq, OpenRouter, HF)
  + parámetros opcionales de consulta (top_k, temperatura, umbral de similitud)
        │
        ▼
[4. CONSULTAR Y EXPLORAR]
  Pregunta del usuario ──► Vectorización de la consulta ──► Búsqueda en DB Vectorial
  ──► Chunks recuperados (con score y citas) ──► Respuesta en streaming del modelo elegido
```

---

## 3. Parámetros Recomendados para la Ingesta

Para equilibrar **simplicidad para principiantes** y **control para usuarios avanzados**, se recomienda dividir los parámetros de ingesta en dos niveles (y ofrecer *presets* rápidos como *"Equilibrado"*, *"Alta precisión"* o *"Documentos largos"*):

### 3.1 Parámetros Esenciales (Visibles por defecto)

| Parámetro | Valores / Rango Recomendado | Por qué importa |
| :--- | :--- | :--- |
| **Estrategia de Chunking** (`chunking_strategy`) | `recursivo` *(por defecto)*, `por párrafos/títulos`, `tamaño fijo`, `semántico` | Determina si los cortes respetan la estructura natural del texto o solo longitudes fijas. |
| **Tamaño de Chunk** (`chunk_size`) | `400 – 800` caracteres (o `250 – 512` tokens). Default sugerido: `500` | Chunks muy pequeños pierden contexto; chunks muy grandes diluyen el significado del embedding. |
| **Solapamiento / Overlap** (`chunk_overlap`) | `10% – 20%` del `chunk_size` (ej. `50 – 100`) | Evita que una idea importante quede cortada entre dos fragmentos consecutivos. |
| **Modelo de Embeddings** (`embedding_model`) | Modelos gratuitos/locales (ej. `all-MiniLM-L6-v2`, `bge-small/m3`, `nomic-embed-text`, Gemini/HF free embeddings) | Define la calidad semántica, el soporte multilingüe y la dimensionalidad del vector (384, 768, 1024...). |
| **Colección / Espacio** (`collection_name`) | Texto libre (ej. `default`, `apuntes`, `contratos`) | Permite organizar documentos por tema y consultar solo una colección específica. |

### 3.2 Parámetros Avanzados (Opcionales / Plegables)

| Parámetro | Opciones Sugeridas | Propósito |
| :--- | :--- | :--- |
| **Limpieza de texto** (`text_cleaning`) | Normalizar espacios, quitar encabezados/pies repetidos, limpiar saltos de línea rotos | Mejora notablemente la calidad de PDFs escaneados o mal formateados. |
| **Separadores personalizados** (`separators`) | `["\n\n", "\n", ". ", " "]` | Control fino sobre los puntos de corte preferidos. |
| **Metadatos / Etiquetas** (`tags`, `language`) | Etiquetas libres, idioma del documento | Facilita filtrado posterior y organización en la base vectorial. |
| **Política de duplicados** (`duplicate_policy`) | `omitir`, `reemplazar`, `versionar` (usando hash del archivo) | Evita vectores repetidos al re-subir el mismo documento. |
| **Modo de animación** (`animation_mode`) | `normal`, `paso a paso (educativo)`, `rápido` | Permite disfrutar el proceso visual o agilizar cargas grandes. |

### Formatos de Entrada Sugeridos
- **Base inicial**: `.pdf`, `.txt`, `.md`
- **Expansión natural**: `.docx`, `.csv`, `.html`, pegado de texto directo o URLs.

---

## 4. Diseño de la Animación del Pipeline (Ingesta → Embeddings → DB Vectorial)

La visualización debe construirse de forma **dirigida por eventos** (*event-driven*), de modo que el backend/motor emita estados reales (vía SSE, WebSockets o flujo reactivo) y el frontend los anime de manera fluida.

### Etapas Visuales Recomendadas
1. **Recepción y Lectura (`document_loaded`)**: El archivo entra al flujo mostrando metadatos básicos (tipo, tamaño, páginas/caracteres detectados).
2. **Fragmentación (`chunks_created`)**: El documento se "descompone" visualmente en tarjetas de texto (*chunks*). Al pasar el cursor o hacer clic, el usuario puede inspeccionar el texto del chunk y ver resaltado el *overlap*.
3. **Transformación en Embeddings (`embedding_batch_progress`)**: Cada tarjeta de texto atraviesa un nodo/capa de *Embedding Model* y se transforma en su representación vectorial real (mostrando una muestra legible como `[0.041, -0.182, 0.729, ...]`, su norma/dimensión y progreso por lote).
4. **Persistencia en Base Vectorial (`vectors_stored`)**: Los vectores se desplazan e ingresan en el contenedor/índice de la Base Vectorial, incrementando el contador de vectores persistidos y confirmando que ya están listos para consulta.

### Ideas Opcionales para Expandir la Visualización
- **Mapa vectorial interactivo (2D/3D)**: Proyección (PCA / UMAP / t-SNE) de los embeddings almacenados para ver qué chunks son semánticamente cercanos entre sí.
- **Animación de la consulta**: Mostrar la pregunta transformándose en vector, conectándose con líneas hacia los `top_k` chunks más cercanos en la base vectorial con su puntuación de similitud (*cosine similarity*).
- **Inspector de Base Vectorial**: Panel para explorar colecciones, buscar chunks almacenados y eliminar documentos con reflejo visual inmediato.

---

## 5. Selector de Modelos Gratuitos (LLM Providers)

El sistema debe incluir una capa de abstracción (`LLMProvider`) con un **catálogo dinámico de modelos gratuitos** que el usuario pueda seleccionar antes (o durante) la fase de consulta, sin necesidad de reiniciar la app ni re-indexar los documentos.

### Categorías de Modelos Gratuitos Soportables
1. **Modelos Locales (100% gratis, sin límites de API y privados)**:
   - Ejemplos: **Ollama**, **LM Studio**, **llama.cpp** (modelos como Llama, Qwen, Gemma, Mistral, Phi, DeepSeek).
   - Opcional en navegador: **WebLLM / Transformers.js** (inferencia client-side).
2. **APIs Cloud con Capa Gratuita (*Free Tier*)**:
   - Ejemplos: **Google Gemini (free tier)**, **Groq (free tier)**, **OpenRouter (modelos `:free`)**, **Hugging Face Inference**, **GitHub Models**.
3. **Modo Demo / Fallback sin conexión**:
   - Proveedor simulado o extractivo para probar la UI y los tests sin configurar ninguna API key ni motor local.

### Experiencia en el Selector
- Mostrar claramente si cada modelo está **listo para usar**, requiere **API key gratuita** o requiere **servicio local activo**.
- Permitir cambiar de modelo entre consultas para comparar respuestas usando los mismos documentos ya vectorizados.
- Exponer controles sencillos de consulta: `top_k` (cantidad de fragmentos a recuperar), `score_threshold` (similitud mínima) y `temperature`.

---

## 6. Arquitectura Conceptual Flexible

Cualquier modelo que implemente esta aplicación puede elegir el stack más adecuado (por ejemplo, **FastAPI + React/Next.js**, **Full-stack TypeScript/Next.js**, **Python + Streamlit/Gradio** o **Local-first en navegador**), respetando una separación limpia en 5 módulos lógicos:

1. **Módulo de Ingesta (`ingestion`)**: Validación de archivos, extracción de texto, limpieza y estrategias de chunking.
2. **Módulo de Embeddings (`embeddings`)**: Generación de vectores (batching, soporte local/gratuito y reporte de dimensiones).
3. **Almacenamiento Vectorial (`vector_store`)**: Persistencia real local o embebida (ej. ChromaDB, Qdrant local, FAISS + metadatos, SQLite-vec, LanceDB o pgvector) con operaciones `upsert`, `search`, `list` y `delete`.
4. **Motor de Consulta y Proveedores LLM (`retrieval` + `llm`)**: Búsqueda por similitud, construcción de prompt fundamentado con citas, política de abstención si no hay evidencia y streaming de respuesta desde el modelo gratuito seleccionado.
5. **Capa Visual / UI Interactiva (`ui`)**: Flujo guiado en pasos, lienzo de animación conectado a eventos reales, gestor de colecciones, selector de modelos gratuitos y chat con panel de fuentes.

### Contrato Conceptual de Eventos en Tiempo Real (Ingesta)
Independientemente del lenguaje o framework elegido, se recomienda modelar el progreso de ingesta como un stream de eventos estructurados:

```json
{
  "stage": "parsing | chunking | embedding | storing | completed | error",
  "progress": 0.65,
  "doc_id": "doc-uuid",
  "payload": {
    "chunk_index": 4,
    "total_chunks": 12,
    "chunk_preview": "Texto del fragmento...",
    "vector_dimensions": 384,
    "vector_preview": [0.023, -0.114, 0.489, -0.052],
    "collection": "default"
  }
}
```

---

## 7. Fundamentos de Calidad, Grounding y Seguridad

Aunque la arquitectura sea flexible, toda implementación debe cuidar:
- **Respuestas fundamentadas (Grounding)**: Incluir siempre las fuentes recuperadas (archivo, fragmento, página/sección y score) junto a cada respuesta. Si el contexto no contiene la respuesta, indicarlo claramente en lugar de inventar.
- **Persistencia real**: Los embeddings deben quedar guardados en disco/DB vectorial para sobrevivir recargas de página o reinicios del servidor.
- **Protección básica**:
  - Delimitar claramente el contexto recuperado en el prompt para mitigar *indirect prompt injection*.
  - Validar tamaño y tipo de archivos subidos.
  - Nunca guardar API keys en el código ni exponerlas en el repositorio (usar `.env` y `.env.example`, o configuración en sesión).
- **Verificabilidad**: Incluir al menos pruebas básicas del ciclo `ingesta -> embeddings -> persistencia -> consulta` que puedan ejecutarse sin depender de servicios de pago.

---

## 8. Espacio Abierto para Profundización y Expansión

Los siguientes puntos son **sugerencias abiertas** que cualquier modelo de IA que continúe este proyecto puede explorar, priorizar o ampliar libremente según las necesidades del usuario:

- **Comparador de chunking**: Subir el mismo documento con dos configuraciones distintas y comparar visualmente qué chunks recupera cada una.
- **Búsqueda híbrida + Reranking**: Combinar similitud vectorial con búsqueda léxica (BM25) y reordenamiento (*cross-encoder*) mostrando cómo cambia el ranking en la animación.
- **Mapa interactivo del espacio vectorial**: Visualización 2D/3D de clusters de chunks y la posición de la consulta del usuario en ese espacio.
- **Modo Agentic RAG**: Incorporar agentes (Router, Query Rewriter, Retriever, Verifier) con trazado visual de decisiones.
- **Evaluación educativa**: Métricas simples de fidelidad (*faithfulness*), relevancia y latencia visibles por consulta.
- **Gestión multi-documento y sesiones**: Historial conversacional persistente, filtros por colección/etiquetas y exportación de resultados.

---

## 9. Hoja de Ruta Sugerida (Orientativa)

- [ ] **Etapa 1 — Núcleo Visual e Ingesta**: Subida de archivos, formulario de parámetros recomendados, persistencia vectorial real y animación del flujo `Documento → Chunks → Embeddings → DB Vectorial`.
- [ ] **Etapa 2 — Modelos Gratuitos y Consulta RAG**: Catálogo extensible de modelos gratuitos (local + free tier), chat con streaming, visualización de chunks recuperados y citas verificables.
- [ ] **Etapa 3 — Profundización Interactiva**: Animación de la búsqueda vectorial, inspector de colecciones/vectores, comparación de parámetros o proyección 2D de embeddings.
- [ ] **Etapa 4 — Capacidades Avanzadas (Opcional)**: Búsqueda híbrida, reranking, modo agéntico y métricas de evaluación.

---

## 10. Decisiones Concretas para la v1 (Propuesta — pendiente de aprobación)

> Las secciones 1–9 describen la visión abierta. Esta sección fija **una sola opción por decisión** para que la Etapa 1 se pueda construir sin ambigüedad. Todo lo no listado aquí queda para etapas posteriores.

### 10.1 Stack Elegido

| Capa | Elección v1 | Motivo |
| :--- | :--- | :--- |
| Backend | **FastAPI** (Python) | El ecosistema de embeddings y bases vectoriales es nativo en Python. |
| Extracción de texto | **`pypdf`** para `.pdf`; lectura directa para `.txt` y `.md` | Sin dependencias pesadas. |
| Embeddings | **`sentence-transformers` + `all-MiniLM-L6-v2`** (384 dims, local, gratis) | Corre en CPU, sin API key. |
| Base vectorial | **ChromaDB en modo persistente** (`./data/chroma`) | Embebida, sin servidor aparte, sobrevive reinicios. |
| Eventos en tiempo real | **SSE (Server-Sent Events)** | El flujo es unidireccional (servidor → UI); más simple que WebSockets. |
| Frontend | **React + Vite**, animaciones con CSS / Framer Motion | Ligero y suficiente para el lienzo animado. |

### 10.2 Alcance Recortado de la Etapa 1

- **Chunking**: solo `recursivo` (con `chunk_size` y `chunk_overlap` configurables). `por párrafos`, `tamaño fijo` y `semántico` quedan para después.
  - *Nota:* el chunking `semántico` necesita embeddings **durante** la fragmentación, lo que cambia el orden del pipeline y de la animación. Debe diseñarse aparte.
- **Duplicados**: solo `omitir` (por hash del archivo). `reemplazar` y `versionar` después.
- **Animación**: solo modo `normal`. `paso a paso` y `rápido` después.
- **Formatos**: `.pdf`, `.txt`, `.md`.
- **LLM**: ninguno en la Etapa 1 (la consulta llega en la Etapa 2, empezando por Ollama + un proveedor cloud free tier).

### 10.3 Reglas que Faltaban en la Especificación

1. **Una colección = un modelo de embeddings.** Guardar el nombre del modelo y la dimensión en los metadatos de la colección. Rechazar la ingesta o la consulta si el modelo no coincide: los vectores de modelos distintos no son comparables.
2. **Modo demo también para embeddings.** Además del LLM simulado (§5.3), debe existir un embedder falso y determinista (p. ej. hash → vector) para que los tests y la demo funcionen sin descargar ningún modelo.
3. **Límites explícitos** (configurables por `.env`):
   - Tamaño máximo de archivo: **20 MB**.
   - Máximo de chunks por documento: **2 000**.
4. **PDFs escaneados**: si la extracción devuelve (casi) cero texto, emitir un evento `error` claro ("el PDF no contiene texto extraíble; se requiere OCR") en lugar de crear chunks vacíos. El OCR queda fuera de la v1.
5. **Persistencia**: la v1 persiste en el servidor (ChromaDB en disco). La variante *local-first en navegador* (IndexedDB) queda descartada para la v1.

### 10.4 Criterio de "Hecho" de la Etapa 1

Un único test de punta a punta, ejecutable sin red ni modelos descargados (usando el embedder falso):

```text
subir .txt ──► chunks creados ──► vectores guardados en Chroma
           ──► reiniciar cliente de Chroma ──► búsqueda devuelve el chunk esperado
```

Más una comprobación manual: subir un PDF real y ver la animación recorrer las 4 etapas con datos reales (número de chunks, dimensión 384 y muestra del vector).
