"""导出接口：将四级测试树转为 Excel 行、预览统计，并提供 Markdown 与流式下载。"""

from urllib.parse import quote

from fastapi import APIRouter, HTTPException
from fastapi.responses import PlainTextResponse, Response

from app.core.config import settings
from app.schemas.models import ExportExcelRequest, ExportExcelResponse, ExportPreviewResponse
from app.services.excel_exporter import build_export_filename, export_cases_to_excel, flatten_tree_to_cases
from app.services.tree_validator import tree_to_markdown, validate_four_level_tree

router = APIRouter()
XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _preview_payload(cases: list[dict[str, str]]) -> ExportPreviewResponse:
    # 预览统计与实际导出共用同一批扁平化用例，避免页面数字和文件不一致。
    priority_counts = {"P0-High": 0, "P1-Medium": 0, "P2-Low": 0}
    for case in cases:
        priority = case.get("Priority", "P1-Medium")
        priority_counts[priority] = priority_counts.get(priority, 0) + 1
    return ExportPreviewResponse(
        cases=cases,
        total=len(cases),
        priority_counts=priority_counts,
        empty_expected_count=sum(1 for case in cases if not case.get("Expected Result")),
    )


@router.post("/export/excel", response_model=ExportExcelResponse)
def export_tree_excel(payload: ExportExcelRequest) -> ExportExcelResponse:
    # 兼容旧下载方式：先落盘再返回 /exports URL，生产环境下该路径也受鉴权保护。
    try:
        validate_four_level_tree(payload.tree_data)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"导出前校验失败：{exc}") from exc

    output_name = build_export_filename()
    output_path = settings.exports_dir / output_name
    cases = flatten_tree_to_cases(payload.tree_data)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_bytes(export_cases_to_excel(cases))
    return ExportExcelResponse(file_name=output_name, download_url=f"/exports/{output_name}", rows=len(cases))


@router.post("/export/preview", response_model=ExportPreviewResponse)
def preview_tree_excel(payload: ExportExcelRequest) -> ExportPreviewResponse:
    return _preview_payload(flatten_tree_to_cases(payload.tree_data))


@router.post("/export")
def export_tree_excel_stream(payload: ExportExcelRequest) -> Response:
    # 新页面优先使用流式下载，减少服务端长期保留导出文件。
    try:
        validate_four_level_tree(payload.tree_data)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"导出前校验失败：{exc}") from exc

    file_name = build_export_filename()
    content_disposition = f"attachment; filename*=UTF-8''{quote(file_name)}"
    return Response(
        content=export_cases_to_excel(flatten_tree_to_cases(payload.tree_data)),
        media_type=XLSX_MEDIA_TYPE,
        headers={"Content-Disposition": content_disposition},
    )


@router.post("/export/markdown", response_class=PlainTextResponse)
def export_tree_markdown(payload: ExportExcelRequest) -> str:
    return tree_to_markdown(payload.tree_data)
