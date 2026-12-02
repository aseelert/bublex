#!/bin/bash

# Rebuild Milvus Service
# ======================
# This script rebuilds the Milvus embeddings by:
# 1. Deleting all existing chunks from Milvus
# 2. Getting all notes from SQLite via API
# 3. Regenerating embeddings for each note using API endpoints
# 4. Verifying the data was created correctly
#
# Usage:
#   ./scripts/rebuild_milvus.sh [API_BASE_URL]
#
# Example:
#   ./scripts/rebuild_milvus.sh http://localhost:8000

set -e  # Exit on error

# Default API base URL
API_BASE_URL="${1:-http://localhost:8000}"
API_PREFIX="${API_BASE_URL}/api"

echo "========================================="
echo "Rebuilding Milvus Embeddings"
echo "========================================="
echo "API Base URL: ${API_BASE_URL}"
echo ""

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Function to check if API is available
check_api() {
    echo "Checking API availability..."
    if curl -s -f "${API_BASE_URL}/health" > /dev/null; then
        echo -e "${GREEN}✓ API is available${NC}"
        return 0
    else
        echo -e "${RED}✗ API is not available at ${API_BASE_URL}${NC}"
        echo "Please make sure the backend server is running."
        exit 1
    fi
}

# Function to delete all Milvus chunks
delete_all_chunks() {
    echo ""
    echo "Step 1: Deleting all existing Milvus chunks..."
    response=$(curl -s -w "\n%{http_code}" -X DELETE "${API_PREFIX}/milvus/chunks")
    http_code=$(echo "$response" | tail -n1)
    body=$(echo "$response" | sed '$d')
    
    if [ "$http_code" -eq 204 ]; then
        echo -e "${GREEN}✓ All chunks deleted${NC}"
    else
        echo -e "${YELLOW}⚠ Warning: Delete returned HTTP ${http_code}${NC}"
        echo "Response: $body"
    fi
}

# Function to get all accounts
get_all_accounts() {
    echo ""
    echo "Step 2: Getting all accounts from SQLite..."
    response=$(curl -s "${API_PREFIX}/accounts")
    echo "$response" | jq -r '.[] | "\(.id)|\(.name)"' 2>/dev/null || echo "$response"
}

# Function to get all notes for an account
get_notes_for_account() {
    local account_id=$1
    curl -s "${API_PREFIX}/accounts/${account_id}/notes"
}

# Function to regenerate embedding for a note
regenerate_note_embedding() {
    local note_id=$1
    local note_title=$2
    echo -n "  Regenerating embedding for note ${note_id} (${note_title:0:50})... "
    
    response=$(curl -s -w "\n%{http_code}" -X POST "${API_PREFIX}/notes/${note_id}/embedding")
    http_code=$(echo "$response" | tail -n1)
    body=$(echo "$response" | sed '$d')
    
    if [ "$http_code" -eq 200 ]; then
        embedding_ready=$(echo "$body" | jq -r '.embedding_ready' 2>/dev/null || echo "false")
        if [ "$embedding_ready" = "true" ]; then
            echo -e "${GREEN}✓${NC}"
            return 0
        else
            echo -e "${YELLOW}⚠ (embedding_ready=false)${NC}"
            return 1
        fi
    else
        echo -e "${RED}✗ (HTTP ${http_code})${NC}"
        echo "    Response: $body"
        return 1
    fi
}

# Function to verify Milvus data
verify_milvus_data() {
    echo ""
    echo "Step 4: Verifying Milvus data..."
    
    # Get stats
    stats=$(curl -s "${API_PREFIX}/milvus/stats")
    total_chunks=$(echo "$stats" | jq -r '.total_chunks' 2>/dev/null || echo "0")
    unique_notes=$(echo "$stats" | jq -r '.unique_notes' 2>/dev/null || echo "0")
    unique_accounts=$(echo "$stats" | jq -r '.unique_accounts' 2>/dev/null || echo "0")
    
    echo "  Total chunks: ${total_chunks}"
    echo "  Unique notes: ${unique_notes}"
    echo "  Unique accounts: ${unique_accounts}"
    
    if [ "$total_chunks" -gt 0 ]; then
        echo -e "${GREEN}✓ Milvus contains data${NC}"
        
        # Show sample chunks with all fields
        echo ""
        echo "Sample chunks (first 3) - showing all stored fields:"
        sample_chunks=$(curl -s "${API_PREFIX}/milvus/chunks?limit=3")
        
        # Display each chunk with all fields
        echo "$sample_chunks" | jq -r '.chunks[] | 
            "  ┌─────────────────────────────────────────────────────────\n" +
            "  │ Chunk ID: \(.id)\n" +
            "  │ Account ID: \(.account_id) | Account Name: \(.account_name // "N/A")\n" +
            "  │ Note ID: \(.note_id) | Chunk Index: \(.chunk_index)\n" +
            "  │ Title: \(.title // "N/A")\n" +
            "  │ Chunk Text: \(.chunk_text[0:100] // "N/A")\(if .chunk_text | length > 100 then "..." else "" end)\n" +
            "  │ Tags: \(.tags // "N/A")\n" +
            "  │ Assigned Persons: \(.assigned_persons // "N/A")\n" +
            "  │ Embedding Dimension: \(.embedding_dimension // 0)\n" +
            "  └─────────────────────────────────────────────────────────"' 2>/dev/null || echo "$sample_chunks"
        
        echo ""
        echo "To see full chunk data, use:"
        echo "  python backend/inspect_milvus.py --limit 10"
        echo "Or via API:"
        echo "  curl ${API_PREFIX}/milvus/chunks?limit=10 | jq"
        
        return 0
    else
        echo -e "${RED}✗ Milvus is empty${NC}"
        return 1
    fi
}

# Main execution
main() {
    check_api
    delete_all_chunks
    
    echo ""
    echo "Step 3: Regenerating embeddings for all notes..."
    
    # Get all accounts
    accounts=$(get_all_accounts)
    if [ -z "$accounts" ]; then
        echo -e "${YELLOW}⚠ No accounts found${NC}"
        exit 0
    fi
    
    total_notes=0
    successful_notes=0
    failed_notes=0
    skipped_notes=0
    
    # Process each account
    while IFS='|' read -r account_id account_name; do
        if [ -z "$account_id" ]; then
            continue
        fi
        
        echo ""
        echo "Processing account ${account_id}: ${account_name}"
        
        # Get notes for this account
        notes=$(get_notes_for_account "$account_id")
        note_count=$(echo "$notes" | jq 'length' 2>/dev/null || echo "0")
        
        if [ "$note_count" -eq 0 ]; then
            echo "  No notes found for this account"
            continue
        fi
        
        echo "  Found ${note_count} note(s)"
        
        # Process each note
        note_ids=$(echo "$notes" | jq -r '.[].id' 2>/dev/null)
        for note_id in $note_ids; do
            if [ -z "$note_id" ]; then
                continue
            fi
            
            total_notes=$((total_notes + 1))
            
            # Get note title
            note_title=$(echo "$notes" | jq -r ".[] | select(.id == ${note_id}) | .title" 2>/dev/null || echo "Unknown")
            
            # Regenerate embedding
            if regenerate_note_embedding "$note_id" "$note_title"; then
                successful_notes=$((successful_notes + 1))
            else
                failed_notes=$((failed_notes + 1))
            fi
            
            # Small delay to avoid overwhelming the API
            sleep 0.1
        done
    done <<< "$accounts"
    
    echo ""
    echo "========================================="
    echo "Summary"
    echo "========================================="
    echo "Total notes processed: ${total_notes}"
    echo -e "${GREEN}Successful: ${successful_notes}${NC}"
    if [ "$failed_notes" -gt 0 ]; then
        echo -e "${RED}Failed: ${failed_notes}${NC}"
    fi
    
    # Verify data
    if verify_milvus_data; then
        echo ""
        echo -e "${GREEN}✓ Rebuild completed successfully!${NC}"
        exit 0
    else
        echo ""
        echo -e "${RED}✗ Rebuild completed but verification failed${NC}"
        exit 1
    fi
}

# Run main function
main
