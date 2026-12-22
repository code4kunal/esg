"""Real files on compliance documents, lifecycle steps and plan actions
(SCHEMA_0008_attachments.sql; storage.require_uploaded; per-record downloads)."""

from __future__ import annotations

import uuid

import pytest
from httpx import AsyncClient
from test_site_actions import _to_plan
from test_site_lifecycle import _act, _site, add_action
from test_site_setup import API, _admin


async def _upload(client, h, name="report.pdf", data=b"%PDF-1.4 test") -> str:
    resp = await client.post(
        f"{API}/uploads/presign",
        headers=h,
        json={"filename": name, "content_type": "application/pdf"},
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    async with AsyncClient() as direct:
        up = await direct.post(
            body["upload_url"], data=body["fields"], files={"file": (name, data)}
        )
    assert up.status_code in (200, 201, 204), up.text
    return body["file_key"]


async def _fetch(url: str) -> bytes:
    async with AsyncClient() as direct:
        r = await direct.get(url)
    assert r.status_code == 200, r.text
    return r.content


@pytest.mark.asyncio
async def test_lifecycle_report_upload_and_download(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    await _act(
        async_client, h, site, "screening", action="complete", documentName="Screen.pdf"
    )
    from test_site_lifecycle import add_finding

    await add_finding(async_client, h, site)

    # A key that was never uploaded, or not one we minted, is refused.
    never = f"{uuid.uuid4()}/missing.pdf"
    resp = await _act(
        async_client,
        h,
        site,
        "assessment",
        action="complete",
        documentName="ESIA.pdf",
        documentKey=never,
    )
    assert resp.status_code == 422
    resp = await _act(
        async_client,
        h,
        site,
        "assessment",
        action="complete",
        documentName="ESIA.pdf",
        documentKey="../../etc/passwd",
    )
    assert resp.status_code == 422

    key = await _upload(async_client, h, "ESIA.pdf", b"%PDF esia")
    resp = await _act(
        async_client,
        h,
        site,
        "assessment",
        action="complete",
        documentName="ESIA.pdf",
        documentKey=key,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["steps"]["assessment"]["hasDocument"] is True

    resp = await async_client.get(
        f"{API}/sites/{site}/lifecycle/assessment/download", headers=h
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["fileName"] == "ESIA.pdf"
    assert await _fetch(resp.json()["downloadUrl"]) == b"%PDF esia"

    resp = await async_client.get(
        f"{API}/sites/{site}/lifecycle/screening/download", headers=h
    )
    assert resp.status_code == 404  # no file on that step


@pytest.mark.asyncio
async def test_action_evidence_upload_and_reopen_clears_it(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    await _to_plan(async_client, h, site)
    a = await add_action(async_client, h, site)

    key = await _upload(async_client, h, "spill-kit.jpg", b"jpgbytes")
    resp = await async_client.post(
        f"{API}/actions/{a}/close", headers=h, json={"evidenceKey": key}
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["hasEvidence"] is True and body["evidenceName"] == "spill-kit.jpg"

    resp = await async_client.get(f"{API}/actions/{a}/evidence", headers=h)
    assert await _fetch(resp.json()["downloadUrl"]) == b"jpgbytes"

    resp = await async_client.post(f"{API}/actions/{a}/reopen", headers=h)
    assert resp.json()["hasEvidence"] is False
    resp = await async_client.get(f"{API}/actions/{a}/evidence", headers=h)
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_compliance_document_file(async_client, db_conn):
    from test_site_setup import _library, _onboard, _state

    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    lib = await _library(async_client, h, state)
    site_id = (await _onboard(async_client, h, state)).json()["id"]
    sc = next(
        r["id"]
        for r in (await _state(async_client, h))["siteCompliances"]
        if r["siteId"] == site_id and r["itemId"] == lib["cto"]
    )
    body = {
        "docType": "certificate",
        "fileName": "cto.pdf",
        "issueDate": "2026-01-01",
        "expiryDate": "2030-12-31",
    }

    resp = await async_client.post(
        f"{API}/site-compliances/{sc}/documents",
        headers=h,
        json={**body, "storageKey": f"{uuid.uuid4()}/nope.pdf"},
    )
    assert resp.status_code == 422

    key = await _upload(async_client, h, "cto.pdf", b"cto")
    resp = await async_client.post(
        f"{API}/site-compliances/{sc}/documents",
        headers=h,
        json={**body, "storageKey": key},
    )
    assert resp.status_code == 201, resp.text
    doc = resp.json()["id"]

    docs = (await _state(async_client, h))["documents"]
    assert next(d for d in docs if d["id"] == doc)["hasFile"] is True
    resp = await async_client.get(
        f"{API}/compliance-documents/{doc}/download", headers=h
    )
    assert await _fetch(resp.json()["downloadUrl"]) == b"cto"


@pytest.mark.asyncio
async def test_attach_report_to_finished_screening(async_client, db_conn):
    from test_site_lifecycle import _act

    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    url = f"{API}/sites/{site}/lifecycle/screening/document"
    key = await _upload(async_client, h, name="screening.pdf")
    resp = await async_client.put(url, headers=h, json={"documentName": "screening.pdf", "documentKey": key})
    assert resp.status_code == 409  # step not started yet
    # every step now needs its report to complete; a later file replaces it
    first = await _upload(async_client, h, name="screening-v1.pdf")
    resp = await _act(
        async_client,
        h,
        site,
        "screening",
        action="complete",
        documentName="screening-v1.pdf",
        documentKey=first,
    )
    assert resp.status_code == 200, resp.text
    resp = await async_client.put(url, headers=h, json={"documentName": "screening.pdf", "documentKey": key})
    assert resp.status_code == 200, resp.text
    s = resp.json()["steps"]["screening"]
    assert s["status"] == "done" and s["hasDocument"] and s["documentName"] == "screening.pdf"
    resp = await async_client.get(f"{API}/sites/{site}/lifecycle/screening/download", headers=h)
    assert resp.status_code == 200
    resp = await async_client.put(
        f"{API}/sites/{site}/lifecycle/risk_category/document",
        headers=h,
        json={"documentName": "x.pdf", "documentKey": key},
    )
    # the risk category step now has a report too, but it hasn't started
    assert resp.status_code == 409
