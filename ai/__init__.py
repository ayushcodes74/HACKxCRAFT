"""Arogya AI/ML package (HackXCraft).

Standalone Python modules returning JSON-serializable dicts so the FastAPI
backend can import them cleanly without coupling to internal ML/OCR logic.
"""

__all__ = [
    "cost_predictor",
    "symptom_router",
    "report_guard",
    "ocr_pipeline",
    "policy_calculator",
    "llm_client",
    "chatbot",
    "data_loader",
]
