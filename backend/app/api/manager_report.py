"""
Manager Report API Endpoints
=============================

REST API endpoints for AI-powered manager report generation.

Endpoints:
    POST /api/manager-report/generate - Generate initial report
    POST /api/manager-report/chat     - Chat with AI about report
    GET  /api/manager-report/data     - Get raw report data
    POST /api/manager-report/export   - Export report as markdown

Related Files:
    - app/services/manager_report_service.py: Core business logic
    - app/services/conversation_context.py: Chat context management
    - app/services/ollama_service.py: AI generation
    - app/services/report_formatter.py: Formatting utilities
"""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from typing import List, Optional, Dict, Any
from sqlalchemy.orm import Session

from app.database import get_db
from app.services.manager_report_service import ManagerReportService
from app.services.ai_activity import AiStopped
from app.services.conversation_context import conversation_manager
from app.services.ollama_service import OllamaService
from app.services.text_generation import TextGenerationError, complete
from app.services.report_formatter import format_report_as_markdown, format_for_ai_prompt

router = APIRouter(prefix="/manager-report", tags=["manager-report"])


# Request/Response Models
class ManagerReportFilters(BaseModel):
    dateRange: Dict[str, str]  # {start: "YYYY-MM-DD", end: "YYYY-MM-DD"}
    accountIds: List[int]
    includeOpportunities: bool = True
    includeActionItems: bool = True
    actionItemStatuses: List[str] = ['open', 'in_progress', 'completed']  # Filter by status
    useMilvus: bool = False  # Enable Milvus for full note content (richer AI context)
    includeArchived: bool = False  # Include archived notes (default: False)
    includePrivate: bool = False  # With no accountIds: also personal accounts (a selected personal account is always reported)


class GenerateReportRequest(BaseModel):
    filters: ManagerReportFilters
    conversation_id: Optional[str] = None


class ChatRequest(BaseModel):
    message: str
    conversation_id: str
    filters: ManagerReportFilters


class ExportRequest(BaseModel):
    report_data: Dict[str, Any]
    conversation_history: str


# Endpoints
@router.post("/generate")
async def generate_report(
    request: GenerateReportRequest,
    db: Session = Depends(get_db)
):
    """
    Generate initial manager report based on filters.
    
    Returns report data and optionally generates AI summary.
    """
    try:
        service = ManagerReportService(db)
        
        # Generate report
        report_data = service.generate_report(
            start_date=request.filters.dateRange['start'],
            end_date=request.filters.dateRange['end'],
            account_ids=request.filters.accountIds if request.filters.accountIds else None,
            include_opportunities=request.filters.includeOpportunities,
            include_action_items=request.filters.includeActionItems,
            action_item_statuses=request.filters.actionItemStatuses,
            use_milvus=request.filters.useMilvus,
            include_archived=request.filters.includeArchived,
            include_private=request.filters.includePrivate,
        )
        
        # Store in conversation context if conversation_id provided
        if request.conversation_id:
            context = conversation_manager.get_or_create_context(request.conversation_id)
            context.set_report_data(report_data)
        
        return report_data
        
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to generate report: {str(e)}")


@router.post("/chat")
def chat_with_report(
    request: ChatRequest,
    db: Session = Depends(get_db)
):
    """
    Chat with AI about the manager report.
    
    Uses conversation context and report data to provide intelligent responses.
    """
    try:
        # Get or create conversation context
        context = conversation_manager.get_or_create_context(request.conversation_id)
        
        # Always regenerate report with current filters to ensure consistency
        # This ensures that if the user changes filters (e.g., includeArchived),
        # the chat responses reflect the current filter state
        # A question that names its own period ("my 2026", "last month", "Q3") is answered for that period
        from app.services.report_period import period_from_question

        start, end = period_from_question(request.message) or (request.filters.dateRange['start'], request.filters.dateRange['end'])
        service = ManagerReportService(db)
        report_data = service.generate_report(
            start_date=start,
            end_date=end,
            account_ids=request.filters.accountIds if request.filters.accountIds else None,
            include_opportunities=request.filters.includeOpportunities,
            include_action_items=request.filters.includeActionItems,
            action_item_statuses=request.filters.actionItemStatuses,
            use_milvus=request.filters.useMilvus,
            include_archived=request.filters.includeArchived,
            include_private=request.filters.includePrivate,
        )
        context.set_report_data(report_data)
        
        # Add user message to context
        context.add_message('user', request.message)
        
        # Build AI context
        ai_context = context.build_ai_context()
        
        # Generate AI response
        ollama = OllamaService()
        
        # Build prompt with manager report instructions (editable via AISettings)
        from app.models.ai_settings import DEFAULT_MANAGER_REPORT_PROMPT
        system_prompt = ollama.get_prompt(
            "manager_report_prompt", DEFAULT_MANAGER_REPORT_PROMPT
        )

        full_prompt = f"{system_prompt}\n\n{ai_context}\n\nUser Question: {request.message}\n\nResponse:"
        
        try:
            response = complete(full_prompt, feature="manager_report")
        except Exception:
            context.messages.pop()  # a question without an answer (stopped or failed) is not part of the conversation
            raise
        
        # Add assistant response to context
        context.add_message('assistant', response)
        
        return {
            'response': response,
            'conversation_id': request.conversation_id,
            'context_used': True,
            'period': {'start': start, 'end': end},
        }
        
    except TextGenerationError as e:
        raise HTTPException(status_code=502, detail=str(e))
    except AiStopped:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Chat failed: {str(e)}")


@router.get("/data")
async def get_report_data(
    start_date: str,
    end_date: str,
    account_ids: Optional[str] = None,
    include_opportunities: bool = True,
    include_action_items: bool = True,
    db: Session = Depends(get_db)
):
    """
    Get raw report data without AI processing.
    
    Query params:
        start_date: YYYY-MM-DD
        end_date: YYYY-MM-DD
        account_ids: Comma-separated list of account IDs
        include_opportunities: bool
        include_action_items: bool
    """
    try:
        service = ManagerReportService(db)
        
        # Parse account IDs
        account_id_list = None
        if account_ids:
            account_id_list = [int(id.strip()) for id in account_ids.split(',')]
        
        report_data = service.generate_report(
            start_date=start_date,
            end_date=end_date,
            account_ids=account_id_list,
            include_opportunities=include_opportunities,
            include_action_items=include_action_items
        )
        
        return report_data
        
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to get report data: {str(e)}")


@router.post("/export")
async def export_report(request: ExportRequest):
    """
    Export report as markdown file.
    
    Includes report data and conversation history.
    """
    try:
        from fastapi.responses import Response
        
        # Format report as markdown
        markdown = format_report_as_markdown(request.report_data)
        
        # Add conversation history if provided
        if request.conversation_history:
            markdown += "\n\n---\n\n## Conversation History\n\n"
            markdown += request.conversation_history
        
        # Return as downloadable file
        return Response(
            content=markdown,
            media_type="text/markdown",
            headers={
                "Content-Disposition": "attachment; filename=manager-report.md"
            }
        )
        
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Export failed: {str(e)}")