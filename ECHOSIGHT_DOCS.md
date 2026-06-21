# EchoSight — Technical Documentation

> **Contact-center call quality review tool for Observe AI**  
> Built as a 24-hour fullstack engineering challenge.

---

## Unique Selling Proposition

**EchoSight turns raw call transcripts into a structured coaching dashboard in a single API call.**

Most QA tools require manual tagging by supervisors. EchoSight does it automatically: ingest a transcript, and within milliseconds you have detected moments, a sentiment arc, an empathy score, a dead-air count, and an overall call quality score — all without any ML model, just deterministic rule-based detection that can explain every finding.

What sets it apart:

| Capability | What it does |
|---|---|
| **Deterministic moment detection** | Rules-based — every flag is traceable to a keyword, phrase, or timestamp gap. No black boxes. |
| **Gemini-powered simulation** | Generate a full realistic call transcript from a one-line issue description, then auto-analyze it. |
| **Live AI agent chat** | Talk to a Gemini-backed contact-center agent in real time, with live moment detection as you type. |
| **Self-validating AI output** | The transcript simulator runs `detectMoments()` on its own output and retries if any moment type is missing. |
| **Swappable storage layer** | `memory-db.js` exports four functions. Replace the file with a Postgres adapter and nothing else changes. |
| **SSE streaming** | Transcript turns arrive one by one over Server-Sent Events, so the UI can animate the call replay. |

---

## System Architecture

```mermaid
graph TD
    Client["Browser / Frontend"]
    
    subgraph Express Server [:3001]
        App["app.js\nCORS + JSON middleware"]
        CallsRouter["routes/calls.js"]
        ChatRouter["routes/chat.js"]
    end

    subgraph Services
        GemSim["gemini-simulator.js\ngenerateTranscript()"]
        ChatAgent["chat-agent.js\ngetGreeting / getChatResponse\ngetFollowUp / getChatSummary"]
        MomDet["moment-detector.js\ndetectMoments()"]
        Summ["summarizer.js\ncomputeSummary()"]
    end

    subgraph Storage
        MemDB["memory-db.js\nsaveCall / getCall\nlistCalls / getMoments"]
        ChatSess["chat-sessions.js\ncreateSession / getSession\ndeleteSession"]
    end

    GeminiAPI["Gemini 2.5 Flash API"]

    Client -->|REST / SSE| App
    App --> CallsRouter
    App --> ChatRouter
    CallsRouter --> GemSim
    CallsRouter --> MomDet
    CallsRouter --> Summ
    CallsRouter --> MemDB
    ChatRouter --> ChatAgent
    ChatRouter --> MomDet
    ChatRouter --> Summ
    ChatRouter --> MemDB
    ChatRouter --> ChatSess
    GemSim --> GeminiAPI
    ChatAgent --> GeminiAPI
```

---

## Module Map (from Knowledge Graph)

The graphify analysis identified **8 functional communities** across 41 nodes:

```mermaid
graph LR
    subgraph C0["LLM Chat Agent Logic"]
        buildSystemPrompt
        getAI
        getGreeting
        getChatResponse
        getChatSummary
        getFollowUp
    end

    subgraph C2["Transcript Simulation & Moment Detection"]
        generateTranscript
        getClient
        detectMoments
        MomentRules["Moment Detection Rules"]
    end

    subgraph C3["Call Summarization & Metrics"]
        computeSummary
        callQualityScore["Call Quality Score"]
        InMemConstraint["In-Memory Storage Constraint"]
    end

    subgraph C1["In-Memory Call Storage & API"]
        saveCall
        getCall
        listCalls
        getMoments
        sendSSE["send() SSE helper"]
    end

    subgraph C4["Chat Session Management"]
        createSession
        getSession
        deleteSession
    end

    subgraph C6_7["Application Shell"]
        indexjs["index.js"]
        appjs["app.js"]
        indexhtml["index.html"]
    end

    getAI --> getGreeting
    getAI --> getChatResponse
    getAI --> getChatSummary
    getAI --> getFollowUp
    buildSystemPrompt --> getGreeting
    buildSystemPrompt --> getChatResponse
    buildSystemPrompt --> getFollowUp
    generateTranscript --> detectMoments
    generateTranscript --> getClient
    detectMoments --> computeSummary
    computeSummary --> callQualityScore
    saveCall --> MemDB[(Map)]
    getCall --> MemDB
    listCalls --> MemDB
    getMoments --> MemDB
```

---

## Data Flow: Ingesting a Call Transcript

```mermaid
sequenceDiagram
    participant Client
    participant calls.js
    participant moment-detector.js
    participant summarizer.js
    participant memory-db.js

    Client->>calls.js: POST /calls { callId, agentName, turns[] }
    calls.js->>moment-detector.js: detectMoments(turns)
    moment-detector.js-->>calls.js: moments[]
    calls.js->>summarizer.js: computeSummary(turns, moments, duration)
    summarizer.js-->>calls.js: summary { callQualityScore, talkTimeSeconds, avgAgentResponseTime, longestTurn, ... }
    calls.js->>memory-db.js: saveCall({ callId, agentName, duration, turns, moments, summary })
    calls.js-->>Client: 201 { callId, momentCount }
```

---

## Data Flow: AI Transcript Simulation (SSE)

```mermaid
sequenceDiagram
    participant Client
    participant calls.js
    participant gemini-simulator.js
    participant GeminiAPI
    participant moment-detector.js
    participant memory-db.js

    Client->>calls.js: GET /calls/simulate/stream?issue=...
    calls.js-->>Client: SSE: event:status (AI generating...)
    calls.js->>gemini-simulator.js: generateTranscript(issue)
    gemini-simulator.js->>GeminiAPI: generateContent (JSON mode, T=0.7)
    GeminiAPI-->>gemini-simulator.js: raw transcript JSON
    gemini-simulator.js->>moment-detector.js: detectMoments(turns) [self-validate]
    alt missing moment types
        gemini-simulator.js->>GeminiAPI: retry with fix hint (T=0.5)
    end
    gemini-simulator.js-->>calls.js: { agentName, duration, turns }
    calls.js-->>Client: SSE: event:start { agentName, turnCount }
    loop each turn (scaled delay: 8% real time, 400ms–2500ms)
        calls.js-->>Client: SSE: event:turn { index, speaker, text, t, moments[] }
    end
    calls.js->>memory-db.js: saveCall(...)
    calls.js-->>Client: SSE: event:complete { callId, summary, momentCount }
```

---

## Data Flow: Live AI Chat Session

```mermaid
sequenceDiagram
    participant Customer as Customer (User)
    participant chat.js
    participant chat-agent.js
    participant GeminiAPI
    participant moment-detector.js
    participant memory-db.js

    Customer->>chat.js: POST /chat/start { agentName }
    chat.js->>chat-agent.js: getGreeting(agentName)
    chat-agent.js->>GeminiAPI: BEGIN_CALL prompt
    GeminiAPI-->>chat-agent.js: greeting text
    chat.js-->>Customer: { sessionId, agentMessage, t:0 }

    loop each customer message
        Customer->>chat.js: POST /chat/:id/message { text }
        chat.js->>chat-agent.js: getChatResponse(geminiHistory, agentName)
        chat-agent.js->>GeminiAPI: full conversation history
        GeminiAPI-->>chat-agent.js: agent reply
        alt agent said "let me check..."
            chat.js->>chat-agent.js: getFollowUp(geminiHistory, agentName)
            chat-agent.js->>GeminiAPI: SYSTEM follow-up trigger
            GeminiAPI-->>chat-agent.js: follow-up text
        end
        chat.js->>moment-detector.js: detectMoments(session.turns)
        chat.js-->>Customer: { agentMessage, customerMoments, agentMoments, followUp }
    end

    Customer->>chat.js: POST /chat/:id/end
    chat.js->>chat-agent.js: getChatSummary(turns, agentName)
    chat-agent.js->>GeminiAPI: transcript + analysis prompt (JSON mode)
    GeminiAPI-->>chat-agent.js: { conclusion, resolved, customerSatisfied, agentPerformance, coachingNote }
    chat.js->>memory-db.js: saveCall(...)
    chat.js-->>Customer: { callId, duration, summary, aiSummary }
```

---

## Moment Detection Rules

`moment-detector.js` applies four deterministic rules to every `turns[]` array:

```mermaid
flowchart TD
    Turn["Turn { speaker, text, t }"]
    
    Turn --> EscCheck{speaker === 'customer'\nAND text contains keyword?}
    EscCheck -- yes --> EscMoment["moment: escalation_signal\nkeywords: cancel, refund, manager,\nlawsuit, ridiculous, unacceptable"]
    
    Turn --> EmpCheck{speaker === 'agent'\nAND text contains phrase?}
    EmpCheck -- yes --> EmpMoment["moment: empathy_statement\nphrases: 'I understand', 'I'm sorry',\n'I apologise', 'I can see why'"]
    
    Turn --> DeadCheck{speaker === 'agent'\nAND prev speaker === 'customer'\nAND gap > 15s?}
    DeadCheck -- yes --> DeadMoment["moment: dead_air\nvalue: Xs gap"]
    
    Turn --> MonoCheck{word count > 50?}
    MonoCheck -- yes --> MonoMoment["moment: long_monologue\nvalue: N words"]
```

Each moment includes: `type`, `turnIndex`, `t` (timestamp), `speaker`, `matchedText`.

---

## Call Quality Score Formula

`summarizer.js` computes a 0–100 score:

```
base = 100
- 10 per unaddressed escalation  (escalations without a matching empathy response)
- 15 per dead air instance
+ 10 if sentimentArc === 'improved'
- 15 if sentimentArc === 'declined'
clamped to [0, 100]
```

**Sentiment arc** is derived by comparing escalation density in the first vs. second half of the call:

```mermaid
graph LR
    A[escalationCount = 0] --> Neutral[arc: neutral]
    B[secondHalfEsc = 0] --> Improved[arc: improved ✓]
    C[firstHalfEsc = 0] --> Declined[arc: declined ✗]
    D[firstHalf > secondHalf] --> Improved
    E[secondHalf > firstHalf] --> Declined
    F[equal] --> Neutral
```

**Empathy score** = `min(1.0, empathyStatements / escalationSignals)` — measures how well the agent responded to escalations.

---

## API Reference

### Calls

| Method | Path | Description |
|---|---|---|
| `POST` | `/calls` | Ingest transcript, detect moments, store |
| `GET` | `/calls` | List all calls (`?agent=` filter supported) |
| `GET` | `/calls/:id` | Full call with annotated turns + summary |
| `GET` | `/calls/:id/moments` | Moments list only (sidebar use) |
| `POST` | `/calls/simulate` | Generate transcript via Gemini, analyze, store |
| `GET` | `/calls/simulate/stream` | SSE: generate + stream turns one-by-one |

### Chat

| Method | Path | Description |
|---|---|---|
| `POST` | `/chat/start` | Start session, AI greets customer |
| `POST` | `/chat/:id/message` | Customer message → AI response (+ optional follow-up) |
| `POST` | `/chat/:id/end` | Save call, generate AI coaching summary, tear down session |

---

### POST /calls — Request

```json
{
  "callId": "call-001",
  "agentName": "Priya",
  "duration": 180,
  "turns": [
    { "speaker": "agent", "text": "Thank you for calling...", "t": 0 },
    { "speaker": "customer", "text": "This is ridiculous, I want a refund!", "t": 8 }
  ]
}
```

### GET /calls/:id — Response

```json
{
  "callId": "call-001",
  "agentName": "Priya",
  "duration": 180,
  "turns": [
    {
      "speaker": "customer",
      "text": "This is ridiculous, I want a refund!",
      "t": 8,
      "moments": [
        { "type": "escalation_signal", "turnIndex": 1, "t": 8, "speaker": "customer", "matchedText": "ridiculous" }
      ]
    }
  ],
  "summary": {
    "totalTurns": 12,
    "agentTurnCount": 6,
    "customerTurnCount": 6,
    "talkRatio": { "agent": 50, "customer": 50 },
    "talkTimeSeconds": { "agent": 95, "customer": 75, "agentPct": 56, "customerPct": 44 },
    "avgTurnWords": { "agent": 22, "customer": 18, "overall": 20 },
    "longestTurn": { "speaker": "customer", "words": 67, "turnIndex": 3, "t": 24, "preview": "I've been waiting three weeks for this refund and nobody has bothered to..." },
    "avgAgentResponseTime": 6.5,
    "maxAgentResponseTime": 22,
    "longestSilence": 22,
    "firstResponseTime": 0,
    "escalationCount": 2,
    "empathyScore": 1.0,
    "empathyCount": 2,
    "agentEmpathyRate": 33,
    "deadAirCount": 1,
    "sentimentArc": "improved",
    "momentBreakdown": { "escalation_signal": 2, "empathy_statement": 2, "dead_air": 1, "long_monologue": 1 },
    "callQualityScore": 85
  }
}
```

---

## Storage Layer

`memory-db.js` is a thin Map wrapper with a clean 4-function contract:

```mermaid
classDiagram
    class MemoryDB {
        -calls: Map
        +saveCall(call) void
        +getCall(id) call|null
        +listCalls(opts) summaryRow[]
        +getMoments(id) moments[]|null
    }

    class Call {
        +callId: string
        +agentName: string
        +duration: number
        +turns: Turn[]
        +moments: Moment[]
        +summary: Summary
    }

    class Turn {
        +speaker: agent|customer
        +text: string
        +t: number
    }

    class Moment {
        +type: string
        +turnIndex: number
        +t: number
        +speaker: string
        +matchedText: string
    }

    class Summary {
        +totalTurns: number
        +agentTurnCount: number
        +customerTurnCount: number
        +talkRatio: object
        +talkTimeSeconds: object
        +avgTurnWords: object
        +longestTurn: object
        +avgAgentResponseTime: number
        +maxAgentResponseTime: number
        +longestSilence: number
        +firstResponseTime: number
        +escalationCount: number
        +empathyScore: number
        +empathyCount: number
        +agentEmpathyRate: number
        +deadAirCount: number
        +sentimentArc: string
        +momentBreakdown: object
        +callQualityScore: number
    }

    MemoryDB --> Call
    Call --> Turn
    Call --> Moment
    Call --> Summary
```

**To swap storage:** replace `memory-db.js` with any adapter that exports the same four functions. No other file needs to change.

---

## Gemini Integration

Two separate Gemini usage patterns:

### 1. Transcript Simulator (`gemini-simulator.js`)
- Model: `gemini-2.5-flash`, JSON mode, temperature 0.7
- Output: full structured transcript with guaranteed moment coverage (self-validates, retries once)
- System prompt enforces 4 hard rules: ≥2 escalations, ≥2 empathy phrases, exactly one dead-air gap >15s, ≥1 monologue >50 words

### 2. Live Chat Agent (`chat-agent.js`)
- Model: `gemini-2.5-flash`, temperature 0.8–0.9
- Stateful conversation via `geminiHistory[]` (role/parts format)
- Auto follow-up: detects "let me check" phrases, triggers a second Gemini call at T+4s
- Post-call coaching summary: JSON mode, temperature 0.3, returns `{ conclusion, resolved, customerSatisfied, agentPerformance, coachingNote }`

---

## Knowledge Graph Insights (from graphify)

Graphify identified the following non-obvious architectural facts:

**God Nodes** (highest connectivity — core abstractions):
1. `getAI()` — 5 edges: factory shared by all 4 LLM calls, single point of API key enforcement
2. `buildSystemPrompt()` — 4 edges: shared persona definition that drives empathy scoring accuracy
3. `Observe.AI Challenge Specifications` — 4 edges: the spec is a cross-community bridge between simulation, detection, summarization, and storage design

**Surprising Connection (INFERRED):**
> `generateTranscript()` → calls → `detectMoments()`

The simulator doesn't just produce transcripts — it imports and runs the live moment-detector to validate its own output before returning. This means the simulator is tightly coupled to the detection rules; changing a keyword in `moment-detector.js` immediately affects what the simulator must produce.

**Three Hyperedge Groups:**
- **Moment Detection System** — rules, detector file, detectMoments(), and the problem spec all participate together
- **In-Memory Storage Architecture** — storage constraint + file + all 4 CRUD functions form one coherent bounded context
- **Gemini API LLM Integration** — chat-agent.js and gemini-simulator.js are the only two files that touch the Gemini API; `getAI()` / `getClient()` are their respective factory entry points

---

## Environment Setup

```bash
# in echosight-backend/
echo "GEMINI_API_KEY=your-key-here" > .env
npm install
npm run dev      # nodemon on port 3001
# or
npm start        # node index.js
```

Required: `GEMINI_API_KEY` in `.env` at the repo root (one level above `echosight-backend/`).  
Live chat and simulation endpoints will return `502` without it. Static transcript ingestion (`POST /calls`) works without it.

---

## What's Next

| Area | Gap | Suggested approach |
|---|---|---|
| Frontend | No React UI yet | Wire to `http://localhost:3001`; start with `GET /calls` list + `GET /calls/:id` detail |
| Persistence | In-memory resets on restart | Drop-in Postgres adapter for `memory-db.js` |
| Auth | No auth on any endpoint | Add API key middleware at `app.js` level |
| Keyword config | Keywords hardcoded in `moment-detector.js` | Move to a config file or DB table for per-client customization |
| Streaming chat | Chat is request/response, not streamed | Add SSE to `/chat/:id/message` for token-by-token output |
