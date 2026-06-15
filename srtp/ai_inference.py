"""
Qwen visual model inference utilities for defect analysis.
"""
from __future__ import annotations

import base64
import json
import os
import re
from dataclasses import dataclass
from typing import Optional

import requests


DEFAULT_LABELS = ["裂缝", "混凝土剥落", "渗水痕迹", "钢筋外露", "表面磨损"]


class AIInferenceError(RuntimeError):
    """Raised when AI model cannot run inference."""


@dataclass
class InferenceResult:
    label: str
    confidence: float
    bbox: dict
    model: str

    def to_dict(self) -> dict:
        return {
            "label": self.label,
            "confidence": self.confidence,
            "bbox": self.bbox,
            "model": self.model,
        }


class QwenDefectInferencer:
    """Inferencer that calls Qwen multimodal model through DashScope API."""

    def __init__(self):
        labels = os.getenv("AI_MODEL_LABELS", "")
        self.labels = [x.strip() for x in labels.split(",") if x.strip()] or DEFAULT_LABELS
        self.api_key = os.getenv("QWEN_API_KEY", "")
        self.model = os.getenv("QWEN_MODEL", "")
        self.base_url = os.getenv("QWEN_BASE_URL", "https://dashscope.aliyuncs.com/compatible-mode/v1")
        self.timeout = int(os.getenv("QWEN_TIMEOUT_SEC", "60"))
        self.det_threshold = float(os.getenv("AI_DET_THRESHOLD", "0.35"))
        self.total_tokens = 0
        self.prompt_tokens = 0
        self.completion_tokens = 0
        self.call_count = 0

    @staticmethod
    def _clamp01(value: float) -> float:
        return max(0.0, min(1.0, float(value)))

    @classmethod
    def _normalize_bbox(cls, bbox: dict) -> dict:
        x = cls._clamp01(bbox.get("x", 0.05))
        y = cls._clamp01(bbox.get("y", 0.05))
        w = cls._clamp01(bbox.get("w", 0.9))
        h = cls._clamp01(bbox.get("h", 0.9))
        return {"x": round(x, 4), "y": round(y, 4), "w": round(w, 4), "h": round(h, 4)}

    @staticmethod
    def _extract_json(raw_text: str) -> dict:
        text = raw_text.strip()
        if text.startswith("```"):
            text = re.sub(r"^```[a-zA-Z]*\n?", "", text)
            text = re.sub(r"\n?```$", "", text)

        try:
            return json.loads(text)
        except json.JSONDecodeError:
            match = re.search(r"\{[\s\S]*\}", text)
            if not match:
                raise AIInferenceError("千问返回内容无法解析为 JSON")
            try:
                return json.loads(match.group(0))
            except json.JSONDecodeError as exc:
                raise AIInferenceError("千问返回 JSON 格式不合法") from exc

    def _build_payload(self, image_path: str) -> dict:
        with open(image_path, "rb") as f:
            encoded = base64.b64encode(f.read()).decode("utf-8")

        prompt = (
            "你是建筑缺陷识别助手。请根据图片仅返回 JSON，不要返回任何解释。\n"
            "字段要求：\n"
            '1) label: string，必须从该列表选择一个：["裂缝","混凝土剥落","渗水痕迹","钢筋外露","表面磨损"]\n'
            "2) confidence: number，范围 0~100\n"
            "3) bbox: object，包含 x,y,w,h，范围均为 0~1（归一化坐标）\n"
            "输出示例："
            '{"label":"裂缝","confidence":87.5,"bbox":{"x":0.12,"y":0.18,"w":0.43,"h":0.29}}'
        )

        return {
            "model": self.model,
            "temperature": 0.1,
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": prompt},
                        {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{encoded}"}},
                    ],
                }
            ],
        }

    def infer_image(self, image_path: str) -> InferenceResult:
        if not self.api_key:
            raise AIInferenceError("未配置 QWEN_API_KEY")
        if not self.model:
            raise AIInferenceError("未配置 QWEN_MODEL")

        url = f"{self.base_url.rstrip('/')}/chat/completions"
        headers = {"Authorization": f"Bearer {self.api_key}", "Content-Type": "application/json"}
        payload = self._build_payload(image_path)

        try:
            response = requests.post(url, headers=headers, json=payload, timeout=self.timeout)
        except requests.RequestException as exc:
            raise AIInferenceError(f"千问请求失败: {exc}") from exc

        if response.status_code >= 400:
            raise AIInferenceError(f"千问接口报错: HTTP {response.status_code} - {response.text[:300]}")

        try:
            data = response.json()
            content = data["choices"][0]["message"]["content"]
            usage = data.get("usage", {})
            self._add_tokens(
                usage.get("prompt_tokens", 0),
                usage.get("completion_tokens", 0),
                usage.get("total_tokens", 0),
            )
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise AIInferenceError("千问接口返回结构异常") from exc

        result = self._extract_json(content)
        label = str(result.get("label", "")).strip()
        confidence = float(result.get("confidence", 0))
        bbox = self._normalize_bbox(result.get("bbox", {}))

        if label not in self.labels:
            label = self.labels[0]
        confidence = max(0.0, min(100.0, confidence))

        if confidence / 100.0 < self.det_threshold:
            bbox = {"x": 0.05, "y": 0.05, "w": 0.9, "h": 0.9}

        return InferenceResult(
            label=label,
            confidence=round(confidence, 1),
            bbox=bbox,
            model=f"qwen:{self.model}",
        )

    def _add_tokens(self, prompt: int, completion: int, total: int):
        self.prompt_tokens += prompt
        self.completion_tokens += completion
        self.total_tokens += total
        self.call_count += 1

    def status(self) -> dict:
        """返回模型状态。不暴露 API Key / base_url 等敏感信息。"""
        return {
            "backend": "qwen",
            "model": self.model,
            "labels": self.labels,
            "total_tokens": self.total_tokens,
            "prompt_tokens": self.prompt_tokens,
            "completion_tokens": self.completion_tokens,
            "call_count": self.call_count,
        }


_inferencer: Optional[QwenDefectInferencer] = None


def get_inferencer() -> QwenDefectInferencer:
    global _inferencer
    if _inferencer is None:
        _inferencer = QwenDefectInferencer()
    return _inferencer
