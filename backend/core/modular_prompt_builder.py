import html
import re
from typing import Any, Dict, List, Optional, Tuple

from core.content_modes import (
    CONTENT_MODE_GAMING,
    CONTENT_MODE_PODCAST,
    DEFAULT_CONTENT_MODE,
    default_preset_id_for_mode,
    normalize_content_mode,
    validate_content_mode,
)

_RE_BR_TAG = re.compile(r"<br\s*/?>", re.IGNORECASE)
_RE_LIST_OPEN_TAG = re.compile(r"</?(?:ul|ol)(?:\s[^>]*)?>", re.IGNORECASE)
_RE_LI_OPEN_TAG = re.compile(r"<li(?:\s[^>]*)?>", re.IGNORECASE)
_RE_BLOCK_CLOSE_TAG = re.compile(r"</(?:p|div|li|h[1-6]|blockquote|tr)>", re.IGNORECASE)
_RE_HTML_TAG = re.compile(r"</?[a-zA-Z][^>]*>")
_RE_EXCESS_NEWLINES = re.compile(r"\n{3,}")

PROMPT_PRESETS: tuple[Dict[str, Any], ...] = (
    {
        "id": "auto",
        "name": "Virality",
        "description": "Identifies highest-retention moments across all styles",
        "icon": "ri:fire-fill",
        "content_mode": CONTENT_MODE_PODCAST,
        "prompt": """Identify compelling, high-retention podcast moments across all styles:
- Unusually honest, bold, or unfiltered statements
- Unexpectedly funny, witty, or relatable punchlines
- Surprising revelations, debunked misconceptions, or eye-opening facts
- Engaging storytelling with strong emotional peaks or plot twists
- Relatable thoughts that make viewers think "that is so honest" or "so relatable".""",
    },
    {
        "id": "humor",
        "name": "Funny & Relatable",
        "description": "Focuses on punchlines, comedic timing, and humor",
        "icon": "ri:emotion-laugh-line",
        "content_mode": CONTENT_MODE_PODCAST,
        "prompt": """Prioritize funny, entertaining, and relatable moments:
- Spontaneous laughter, sharp comedic timing, and witty comebacks
- Absurd, hilarious, or self-deprecating personal experiences
- Punchlines and banter between speakers
- Highly relatable everyday observations that evoke humor
- Moments where the speaker is playfully blunt or sarcastic.""",
    },
    {
        "id": "educational",
        "name": "Educational & Debunk",
        "description": "Debunks myths, explains facts, and provides simple analogies",
        "icon": "ri:lightbulb-line",
        "content_mode": CONTENT_MODE_PODCAST,
        "prompt": """Prioritize educational breakdowns, medical/scientific revelations, and "MYTHS & FACTS" segments:
- Direct debunking of common myths, misconceptions, or dangerous misinformation
- Clear, simple analogies that make complex topics instantly understandable
- Authoritative, passionate, or eye-opening explanations from experts
- Surprising health, science, or life facts that contradict common belief
- Practical, actionable advice backed by solid reasoning.""",
    },
    {
        "id": "storytelling",
        "name": "Story & Deep Talk",
        "description": "Narrative story arcs, turning points, and personal reflections",
        "icon": "ri:mic-line",
        "content_mode": CONTENT_MODE_PODCAST,
        "prompt": """Prioritize narrative story arcs and personal reflections:
- Gripping personal stories (real cases, turning points, failures, triumphs)
- Clear narrative structure: 1. Setup/Context, 2. Conflict/Shocking moment, 3. Resolution/Lesson
- Deep emotional moments, vulnerability, and life lessons
- Sudden twists or realizations where things didn't go as expected
- Stories that keep the audience eager to know what happened next.""",
    },
    {
        "id": "debate",
        "name": "Hot Takes",
        "description": "Bold opinions, passionate arguments, and controversial takes",
        "icon": "ri:flashlight-fill",
        "content_mode": CONTENT_MODE_PODCAST,
        "prompt": """Prioritize controversial, opinionated, and passionate discourse:
- Bold, unfiltered opinions that challenge mainstream consensus
- Passionate arguments, healthy debate, or strong rebuttals
- "Unpopular opinions" delivered with conviction and authentic emotion
- Statements that provoke immediate thought, curiosity, or discussion in the comments
- Raw, direct reactions to pressing societal or industry topics.""",
    },
    {
        "id": "gaming_all",
        "name": "All Highlights",
        "description": "Best gameplay moments across clutches, funny plays, fails, and reactions",
        "icon": "ri:gamepad-line",
        "content_mode": CONTENT_MODE_GAMING,
        "prompt": """Identify standout, high-retention gaming moments across all highlight styles:
- High-skill mechanical outplays, clutches, aces, boss kills, or last-second wins
- Hilarious fails, absurd glitches, friendly fire, and instant karma
- Explosive hype, disbelief, jump scares, or raw rage reactions
- Chaotic teamfight swings or unexpected twists during gameplay
- Tight moments with a clear setup, action peak, and immediate payoff.""",
    },
    {
        "id": "gaming_clutch",
        "name": "Clutch & Big Plays",
        "description": "High-skill outplays, 1vX clutches, boss kills, and last-second wins",
        "icon": "ri:trophy-line",
        "content_mode": CONTENT_MODE_GAMING,
        "prompt": """Prioritize high-skill gameplay mastery and clutch moments:
- 1vX clutches, multi-kills, aces, comeback rounds, and buzzer-beating wins
- Insane aim, movement, timing, parry, or galaxy-brain strategy plays
- High-stakes boss defeats, speedrun breakthroughs, or flawless escapes
- Moments where tension builds sharply right before a decisive play lands
- Teammate or creator hype confirming the payoff of the play.""",
    },
    {
        "id": "gaming_funny",
        "name": "Funny & Fails",
        "description": "Comedic timing, absurd glitches, friendly fire, and instant karma",
        "icon": "ri:emotion-laugh-line",
        "content_mode": CONTENT_MODE_GAMING,
        "prompt": """Prioritize comedic gameplay moments and memorable fails:
- Instant karma, confident calls followed immediately by disaster
- Hilarious physics glitches, unintended bugs, and chaotic misfires
- Friendly fire, accidental betrayals, and miscommunication with teammates
- Sharp comedic timing, witty banter, and contagious laughter
- Short, punchy setups where the visual or audio punchline lands fast.""",
    },
    {
        "id": "gaming_rage",
        "name": "Rage & Reactions",
        "description": "Explosive outbursts, jump scares, disbelief, and peak emotional hype",
        "icon": "ri:fire-fill",
        "content_mode": CONTENT_MODE_GAMING,
        "prompt": """Prioritize peak emotional reactions and explosive gaming energy:
- Raw rage outbursts, salty disbelief, and tilted breakdowns after a bad beat
- Loud jump scares, panicked escapes, and stunned silence turning to shouting
- Extreme celebration, roaring hype, or overwhelming shock at rare drops
- Sudden emotional swings between cocky confidence and total panic
- Authentic, unscripted reactions that hook viewers in the first 3 seconds.""",
    },
)

PROMPT_PRESET_IDS: frozenset[str] = frozenset(p["id"] for p in PROMPT_PRESETS)


class ModularCompositePromptBuilder:
    """
    Modular Composite Prompt Builder
    Dynamically assembles Core Guardrails, Intent Archetypes, Topic Focus Directives,
    and Target Constraints into a high-precision prompt for Gemini hook extraction.
    """

    ARCHETYPES: Dict[str, str] = {p["id"]: p["prompt"] for p in PROMPT_PRESETS}

    @classmethod
    def list_presets(cls, content_mode: Optional[str] = None) -> List[Dict[str, Any]]:
        """Return defensive copies of the canonical read-only Prompt Presets catalog."""
        target_mode = validate_content_mode(content_mode) if content_mode is not None else None
        return [
            {
                "id": p["id"],
                "name": p["name"],
                "description": p["description"],
                "icon": p["icon"],
                "content_mode": p["content_mode"],
                "prompt": p["prompt"],
                "isPreset": True,
            }
            for p in PROMPT_PRESETS
            if target_mode is None or p["content_mode"] == target_mode
        ]

    def __init__(self):
        pass

    @staticmethod
    def sanitize_archetype_text(text: str) -> str:
        """Strip rich-text HTML markup while keeping readable structure and entities intact."""
        normalized = _RE_BR_TAG.sub("\n", text)
        normalized = _RE_LIST_OPEN_TAG.sub("\n", normalized)
        normalized = _RE_LI_OPEN_TAG.sub("- ", normalized)
        normalized = _RE_BLOCK_CLOSE_TAG.sub("\n", normalized)
        normalized = _RE_HTML_TAG.sub("", normalized)
        normalized = html.unescape(normalized).replace("\u00a0", " ")
        lines = [line.strip() for line in normalized.splitlines()]
        collapsed = _RE_EXCESS_NEWLINES.sub("\n\n", "\n".join(lines))
        return collapsed.strip()

    @classmethod
    def _sanitize_archetype_text(cls, text: str) -> str:
        return cls.sanitize_archetype_text(text)

    @staticmethod
    def _compute_soft_hook_floor(video_duration: Optional[float]) -> Optional[int]:
        """Compute a soft duration-scaled coverage sanity floor (~1 hook per 3.5 minutes)."""
        if video_duration is None or video_duration < 180.0:
            return None
        return max(2, int(round(video_duration / 210.0)))

    @classmethod
    def _build_coverage_instruction(
        cls,
        *,
        auto_hooks: bool,
        num_hooks: int,
        duration_ref: Optional[float],
        subject: str,
        duration_label: str,
    ) -> str:
        soft_floor = cls._compute_soft_hook_floor(duration_ref)
        if not auto_hooks:
            return (
                f"Scan the ENTIRE {subject} chronologically from start to finish and find {num_hooks} "
                "distinct standalone hooks distributed across the timeline."
            )
        lines = [
            f"Scan the ENTIRE {subject} chronologically and extract EVERY standalone hook worth clipping (virality_score >= 70): standout peaks (90-100) AND strong secondary moments (70-89). Scan beginning, middle, and end evenly — do not stop early.",
        ]
        if soft_floor is not None and duration_ref is not None:
            duration_mins = duration_ref / 60.0
            lines.append(
                f"COVERAGE SANITY CHECK: For a ~{duration_mins:.1f}-minute {duration_label}, a thorough chronological scan typically uncovers at least {soft_floor}+ hooks — with NO upper cap. If more strong moments exist, return ALL of them; skip slow or repetitive parts rather than inventing weak filler."
            )
        else:
            lines.append(
                "Return EVERY genuinely strong standalone hook across the timeline with NO upper cap — do not stop early, and skip weak filler."
            )
        return "\n".join(lines)

    @staticmethod
    def _format_sweet_spot(min_duration: int, max_duration: int) -> str:
        """Format target clip sweet spot dynamically from configured bounds."""
        if min_duration >= max_duration:
            return f"around {min_duration} seconds"
        sweet_max = min(max_duration, max(min_duration + 30, 90))
        return f"{min_duration}-{sweet_max} seconds"

    def build_prompt(
        self,
        transcript_text: str,
        preset_id: str = "auto",
        custom_archetype: Optional[str] = None,
        focus_topic: Optional[str] = None,
        min_duration: int = 30,
        max_duration: int = 180,
        num_hooks: int = 10,
        auto_hooks: bool = True,
        video_duration: Optional[float] = None,
        content_mode: str = DEFAULT_CONTENT_MODE,
        signal_summary: Optional[str] = None,
        has_transcript: bool = True,
        scan_window: Optional[Tuple[int, int, float, float]] = None,
        multimodal_peek_count: int = 0,
    ) -> str:
        """
        Build the complete composite prompt.
        Supports both built-in Smart Presets and Scoped Custom Archetype Templates.
        """
        resolved_mode = normalize_content_mode(content_mode)
        default_archetype_key = default_preset_id_for_mode(resolved_mode)

        sanitized_custom = (
            self._sanitize_archetype_text(custom_archetype)
            if custom_archetype and custom_archetype.strip()
            else ""
        )
        if sanitized_custom:
            archetype_directive = sanitized_custom
        else:
            archetype_key = preset_id.lower() if preset_id else default_archetype_key
            archetype_directive = self.ARCHETYPES.get(
                archetype_key, self.ARCHETYPES[default_archetype_key]
            )

        # 1. Quantity & Chronological Coverage instruction
        hook_count_instruction = self._build_coverage_instruction(
            auto_hooks=auto_hooks,
            num_hooks=num_hooks,
            duration_ref=video_duration,
            subject="transcript",
            duration_label="video",
        )

        # 2. Topic Focus Directive
        topic_directive = ""
        if focus_topic and focus_topic.strip():
            topic_directive = f"""
TOPIC FOCUS DIRECTIVE (HIGH PRIORITY):
The creator specifically requested hooks focusing on: "{focus_topic.strip()}".
Prioritize transcript segments discussing this topic or directly related themes while maintaining strong hook standards.
"""

        # 3. Video Duration & Dynamic Sweet Spot
        sweet_spot = self._format_sweet_spot(min_duration, max_duration)
        video_duration_clause = ""
        if video_duration:
            video_duration_clause = f"\nVIDEO DURATION: The total length is {video_duration:.1f} seconds. ALL selected segments MUST fall between 0 and {video_duration:.1f}."

        # 4. Assemble Composite Prompt
        if resolved_mode == CONTENT_MODE_GAMING:
            window_span: Optional[float] = None
            is_multi_window = scan_window is not None and scan_window[1] > 1
            if is_multi_window and scan_window is not None:
                window_span = max(0.0, float(scan_window[3]) - float(scan_window[2]))
            duration_ref = window_span if (is_multi_window and window_span is not None) else video_duration
            gaming_coverage = self._build_coverage_instruction(
                auto_hooks=auto_hooks,
                num_hooks=num_hooks,
                duration_ref=duration_ref,
                subject="fused timeline",
                duration_label="window" if is_multi_window else "video",
            )

            if is_multi_window and scan_window is not None:
                win_idx, win_total, win_start, win_end = scan_window
                total_note = f" (of {video_duration:.1f}s total VOD)" if video_duration else ""
                gaming_duration_clause = (
                    f"\nSCAN WINDOW ({win_idx}/{win_total}): This prompt covers {win_start:.1f}s to {win_end:.1f}s{total_note}. "
                    f"ALL selected entries MUST fall inside this window; adjacent windows overlap slightly to protect seam moments."
                )
            else:
                gaming_duration_clause = video_duration_clause

            multimodal_block = ""
            if multimodal_peek_count > 0:
                multimodal_block = f"""
MULTIMODAL PEEK EVIDENCE ({multimodal_peek_count} attached):
Inline audio snippets and/or storyboard JPEG frames are attached for top candidate spikes with missing or sparse captions. Each peek is labeled with its exact `[#ID]` entry.
1. Use the attached audio energy/emotion and visual frames to confirm genuine hype, clutches, fails, or reactions and reject false-positive noise spikes.
2. Refine `start_id` and `end_id` boundaries based on what you actually hear and see, and ground `"virality_reason"` in the concrete audio/visual evidence.
"""
            signal_overview_block = (
                f"\nSIGNAL OVERVIEW:\n{signal_summary.strip()}\n"
                if signal_summary and signal_summary.strip()
                else ""
            )
            quote_note = (
                "the backend computes exact timestamps and slices any verbatim spoken quote from your segment IDs (leaving `transcript_quote` empty on non-verbal moments) and attaches Discovery Signal badges automatically."
                if has_transcript
                else "this video has no captions; the backend computes exact timestamps, leaves `transcript_quote` empty, and attaches Discovery Signal badges automatically."
            )
            return f"""You are an expert editor for viral gaming shorts (YouTube Shorts / Reels / TikTok).

Read the fused chronological timeline (speech captions, acoustic audio peaks, YouTube Most Replayed hotspots, and chapter markers) and select compelling, high-retention standalone moments ("hooks").
{gaming_coverage}

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
{archetype_directive}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
{topic_directive}
HOOK SELECTION & FIRST 3 SECONDS TEST:
1. CONTEXT INDEPENDENCE: Viewers must understand the clip without watching earlier parts of the video.
2. FIRST 3 SECONDS TEST: The opening must immediately spark tension, hype, comedy, or shock. Skip slow lobby idle time or warm-up chatter.

NO OVERLAP RULE (CRITICAL):
1. Hooks MUST NOT overlap (`next.start_id <= prev.end_id` on the same moment is forbidden).
2. Back-to-back adjacent hooks ARE allowed when one standalone play or reaction finishes and another begins right away. Merge adjacent entries only when they belong to the same continuous play (within {max_duration}s).

MULTI-SIGNAL TIMELINE GUIDE:
1. `[SPEECH]` marks spoken commentary or reactions when closed captions exist.
2. `[AUDIO_PEAK score (kind, energy, onset, spike)]` marks acoustic bursts, shouting, laughter, jumpscares, or silence-to-spike eruptions.
3. `[MOST_REPLAYED value]` marks YouTube audience replay spikes indicating standout moments.
4. `--- CHAPTER [start-end]: Title ---` provides section context and does NOT have a `#ID` — never cite chapter markers as IDs.
{multimodal_block}
GAMING MOMENT COMPLETION RULE (CRITICAL — SETUP, CLIMAX & PAYOFF):
1. INCLUDE SETUP & PAYOFF: Start just before the setup or tension ramp and end after the climax and immediate reaction land — never cut mid-play or mid-laugh.
2. NO SPOKEN DIALOGUE IS REQUIRED: If an `[AUDIO_PEAK]` or `[MOST_REPLAYED]` spike carries the highlight (even labeled `(no captions)`), select it confidently.
3. SHORT CLIPS ALLOWED: Quick clutches, fails, and jump scares can run as short as {min_duration} seconds (respecting a 5s floor when configured), extending up to {max_duration} seconds only when the full play needs it.

SEGMENT ID & DURATION RULES:
Timeline entries follow `[#ID | start-end] ...`.
1. `start_id` and `end_id` MUST be exact integer `#ID` values taken directly from those entries (`0 <= start_id <= end_id`). Never invent IDs or output raw timestamps.
2. DURATION RANGE: The span of EACH hook (from entry `start_id` to entry `end_id`) MUST BE BETWEEN {min_duration} AND {max_duration} SECONDS. Clips under {min_duration}s are invalid — extend to include setup/payoff or skip.
3. SWEET SPOT: Aim for {sweet_spot} when a play lands cleanly, allowing up to {max_duration} seconds when a continuous sequence genuinely needs it.{gaming_duration_clause}

LANGUAGE & BILINGUAL RULES:
1. Write `"theme"` in the original language spoken (or English if the timeline has no captions). Never translate non-English topics into English.
2. CODE-SWITCHING: Keep mixed languages and native gaming slang natural in `"theme"`.
3. Keep `"virality_reason"` concise in clear English describing what makes the play, reaction, or spike worth clipping.

OUTPUT FORMAT (JSON Array):
Keep each JSON object compact: do NOT copy or repeat transcript text or signal tags — {quote_note}
Output a valid JSON array of objects using this exact key order:
- "theme" (string): short punchy title.
- "start_id" (integer): exact integer `#ID` where the setup begins.
- "end_id" (integer): exact integer `#ID` where the payoff and reaction finish.
- "virality_score" (integer 0-100): calibrated rating (90-100 = standout peak, 75-89 = strong engaging clip, 70-74 = solid secondary moment).
- "virality_reason" (string): concise 1-2 sentence explanation in English describing why this moment hooks viewers.
{signal_overview_block}
FUSED TIMELINE DATA:
{transcript_text}"""

        role_label = "viral podcast shorts"
        prompt = f"""You are an expert editor for {role_label} (YouTube Shorts / Reels / TikTok).

Read the transcript chronologically and select compelling, high-retention standalone moments ("hooks").
{hook_count_instruction}

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
{archetype_directive}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
{topic_directive}
HOOK SELECTION & FIRST 3 SECONDS TEST:
1. CONTEXT INDEPENDENCE: Viewers must understand the clip without watching earlier parts of the video.
2. FIRST 3 SECONDS TEST: The opening line MUST immediately create curiosity, emotion, or surprise. Never open with greetings, intro chatter, or warm-up banter.

NO OVERLAP RULE (CRITICAL):
1. Hooks MUST NOT overlap (`next.start_id <= prev.end_id` on the same spoken span is forbidden).
2. Back-to-back adjacent hooks ARE allowed: when one standalone topic or Q&A ends and a new one starts right away, extract BOTH with no forced cooldown gap. Merge adjacent lines only when they belong to the same continuous point (within {max_duration}s).

BOUNDARY CLEANUP & ACKNOWLEDGMENT FILLER TRAP:
Transcript `#ID` boundaries do NOT always match complete thoughts across any spoken language:
1. NEVER begin `start_id` on host transition cues or filler words ("Next", "Oke, next", "Moving on", "Pertanyaan berikutnya", "Okay", "Yeah", "Iya", "Oke", or equivalents in any spoken language). Begin on the first real hook or question line.
2. Trailing listener backchannels, hesitations, or transitions in ANY spoken language ("yeah", "uh-huh", "right", "okay", "I see", "true", "hmm" / "iya", "iya sih", "oke", "oh gitu", "gitu", "betul", "nah", "next", "oke next" / equivalents in any spoken language) are NEVER valid endpoints. Look 2-3 segments ahead: extend past them if the speaker continues the same thought; otherwise stop on the previous substantive segment so trailing filler is excluded.

THOUGHT COMPLETION RULE (CRITICAL — PAYOFF VERIFICATION):
Before finalizing `end_id`, check 15-30 seconds ahead (and further if the same story/explanation is still unfolding):
1. INCOMPLETE THOUGHT SIGNALS (ANY LANGUAGE): Do NOT stop mid-clause, mid-list ("first..." / "pertama..."), or on a bridge phrase ("so...", "jadi...", "makanya...", "intinya...") when the next lines deliver the conclusion or a contrast/qualifier ("but...", "however...", "tapi...", "padahal...", "cuma...").
2. COMPLETE THE FULL PAYOFF (DO NOT CUT EARLY): Never stop on a teaser or cliffhanger ("the story doesn't end there...", "itu cerita belum selesai..."), bare numbers before the takeaway, or right before a "but / however / tapi / cuma" twist. End only after the speaker lands the full takeaway or resolution, when a new question/topic starts, or before exceeding {max_duration} seconds.

SEGMENT ID & DURATION RULES:
Transcript lines follow `[#ID | start-end] text`.
1. `start_id` and `end_id` MUST be exact integer `#ID` values taken directly from those lines (`0 <= start_id <= end_id`). Never invent IDs or output raw timestamps.
2. DURATION RANGE: The span of EACH hook (from segment `start_id` to segment `end_id`) MUST BE BETWEEN {min_duration} AND {max_duration} SECONDS. Clips under {min_duration}s are invalid — extend to complete the point or skip.
3. SWEET SPOT: Aim for {sweet_spot} when a point lands cleanly, allowing up to {max_duration} seconds when a continuous narrative genuinely needs it.{video_duration_clause}

LANGUAGE & BILINGUAL RULES:
1. Write `"theme"` in the EXACT ORIGINAL LANGUAGE spoken. Never translate non-English topics into English.
2. CODE-SWITCHING: Keep mixed languages and native slang (e.g., Indonesian + English) natural in `"theme"`.
3. Keep `"virality_reason"` concise in clear English.

OUTPUT FORMAT (JSON Array):
Keep each JSON object compact: do NOT copy or repeat spoken transcript text — the backend computes exact timestamps and slices the verbatim quote from your segment IDs.
Output a valid JSON array of objects using this exact key order:
- "theme" (string): short punchy title in the original language spoken.
- "start_id" (integer): exact integer `#ID` where the hook begins.
- "end_id" (integer): exact integer `#ID` where the complete payoff finishes.
- "virality_score" (integer 0-100): calibrated rating (90-100 = standout peak, 75-89 = strong engaging clip, 70-74 = solid secondary moment).
- "virality_reason" (string): concise 1-2 sentence explanation in English describing why this clip hooks viewers.

TRANSCRIPT DATA:
{transcript_text}"""
        return prompt
