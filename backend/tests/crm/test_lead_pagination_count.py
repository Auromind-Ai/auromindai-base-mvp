"""Regression tests for paginated lead total count across filters and workspaces.

Runs inside an isolated temporary PostgreSQL schema and rolls back on teardown.
"""
import os
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from sqlalchemy import ForeignKeyConstraint, MetaData, create_engine, text
from sqlalchemy.orm import Session

from app.models.ai_action import Lead
from app.models.automation import AutomationFlow
from app.models.conversation import Conversation
from app.models.flow_execution import FlowExecutionState, FlowExecutionTrace
from app.models.lead_scoring import LeadScoreHistory, TemplateLog
from app.models.message import Message
from app.models.user import User
from app.models.workspace import WorkspaceMember
from app.schemas.crm_filters import LeadFilters
from app.services.crm.lead_scoring_service import get_workspace_lead_scores


@unittest.skipUnless(
    os.environ.get("CRM_TEST_DATABASE_URL"),
    "Set CRM_TEST_DATABASE_URL to run PostgreSQL integration tests",
)
class LeadPaginationCountTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = create_engine(os.environ["CRM_TEST_DATABASE_URL"])
        cls.connection = cls.engine.connect()
        cls.transaction = cls.connection.begin()
        cls.schema = "crm_count_test_" + uuid4().hex
        cls.connection.execute(text(f'CREATE SCHEMA "{cls.schema}"'))
        cls.connection.execute(text(f'SET LOCAL search_path TO "{cls.schema}"'))
        metadata = MetaData()
        for model in (
            Lead,
            LeadScoreHistory,
            TemplateLog,
            Message,
            User,
            WorkspaceMember,
            Conversation,
            AutomationFlow,
            FlowExecutionState,
            FlowExecutionTrace,
        ):
            table = model.__table__.to_metadata(metadata)
            for constraint in list(table.constraints):
                if isinstance(constraint, ForeignKeyConstraint):
                    table.constraints.remove(constraint)
            table.foreign_keys.clear()
        metadata.create_all(cls.connection)
        cls.db = Session(cls.connection, join_transaction_mode="create_savepoint")
        cls.ws_a, cls.ws_b = uuid4(), uuid4()
        now = datetime(2026, 12, 1, 10, tzinfo=timezone.utc)

        # 150 leads in workspace A across 4 channels (40 wa, 40 ig, 35 twilio, 35 manual)
        sources = (
            ["whatsapp"] * 40
            + ["instagram"] * 40
            + ["twilio"] * 35
            + ["manual"] * 35
        )
        for idx, src in enumerate(sources):
            name = f"TargetSearch Lead {idx}" if idx < 12 else f"Demo Lead {idx}"
            cls.db.add(
                Lead(
                    id=uuid4(),
                    workspace_id=cls.ws_a,
                    conversation_id=uuid4(),
                    name=name,
                    source=src,
                    status="new",
                    score=idx % 100,
                    lead_tier="warm",
                    created_at=now - timedelta(minutes=idx),
                    last_activity_at=now - timedelta(minutes=idx),
                    labels=[],
                )
            )

        # 10 leads in workspace B
        for idx in range(10):
            cls.db.add(
                Lead(
                    id=uuid4(),
                    workspace_id=cls.ws_b,
                    conversation_id=uuid4(),
                    name=f"Other WS Lead {idx}",
                    source="whatsapp",
                    status="new",
                    score=50,
                    lead_tier="warm",
                    created_at=now - timedelta(minutes=idx),
                    last_activity_at=now - timedelta(minutes=idx),
                    labels=[],
                )
            )
        cls.db.flush()

    @classmethod
    def tearDownClass(cls):
        cls.db.close()
        cls.transaction.rollback()
        cls.connection.close()
        cls.engine.dispose()

    def _query(self, workspace_id, **kwargs):
        with patch(
            "app.services.billing.entitlement_service.EntitlementService.get_workspace_entitlement",
            return_value=None,
        ):
            return get_workspace_lead_scores(workspace_id, self.db, **kwargs)

    def test_total_remains_150_across_paginated_pages(self):
        p1 = self._query(self.ws_a, limit=20, offset=0)
        self.assertEqual(len(p1["items"]), 20)
        self.assertEqual(p1["total"], 150)
        self.assertEqual(p1["raw_total"], 150)

        p2 = self._query(self.ws_a, limit=20, offset=20)
        self.assertEqual(len(p2["items"]), 20)
        self.assertEqual(p2["total"], 150)

        p_last = self._query(self.ws_a, limit=20, offset=140)
        self.assertEqual(len(p_last["items"]), 10)
        self.assertEqual(p_last["total"], 150)

    def test_search_and_channel_filters_return_exact_totals(self):
        search_res = self._query(self.ws_a, search="TargetSearch", limit=5, offset=0)
        self.assertEqual(len(search_res["items"]), 5)
        self.assertEqual(search_res["total"], 12)

        for src, expected in (("whatsapp", 40), ("instagram", 40), ("twilio", 35), ("manual", 35)):
            res = self._query(self.ws_a, filters=LeadFilters(sources=[src]), limit=10, offset=0)
            self.assertEqual(len(res["items"]), 10)
            self.assertEqual(res["total"], expected)

    def test_empty_results_and_workspace_isolation(self):
        empty_res = self._query(self.ws_a, search="nonexistent_query_xyz", limit=20, offset=0)
        self.assertEqual(empty_res["items"], [])
        self.assertEqual(empty_res["total"], 0)

        ws_b_res = self._query(self.ws_b, limit=20, offset=0)
        self.assertEqual(len(ws_b_res["items"]), 10)
        self.assertEqual(ws_b_res["total"], 10)


if __name__ == "__main__":
    unittest.main()
