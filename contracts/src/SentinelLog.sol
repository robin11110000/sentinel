// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title SentinelLog
/// @notice Tamper-evident, public record of every decision a Sentinel trading agent makes —
///         trades AND refusals. Each entry extends a hash chain, so the agent cannot later
///         hide, reorder or rewrite a decision without the chain head changing.
/// @dev Holds no funds. The full evidence (prices, TWAP, depth, swaps, AI reasoning) is kept
///      off-chain as JSON; its keccak256 is committed here so anyone can re-check it.
contract SentinelLog {
    // ---- Actions ----
    uint8 public constant ACTION_REFUSE = 0; // opportunity seen, blocked by a check
    uint8 public constant ACTION_BUY = 1;
    uint8 public constant ACTION_SELL = 2;
    uint8 public constant ACTION_HOLD = 3; // nothing worth considering
    uint8 public constant ACTION_STOP = 4; // risk exit (stop-loss / daily limit)

    // ---- Reason flags (bitmask): which integrity / risk checks fired ----
    uint32 public constant FLAG_TWAP_DEVIATION = 1 << 0; // spot moved away from its TWAP
    uint32 public constant FLAG_LARGE_SWAP = 1 << 1; // a large swap just hit the pool
    uint32 public constant FLAG_DEPTH = 1 << 2; // order too large vs pool depth
    uint32 public constant FLAG_NO_EDGE = 1 << 3; // edge does not survive fees + slippage
    uint32 public constant FLAG_REF_UNRELIABLE = 1 << 4; // reference sources disagree / too few
    uint32 public constant FLAG_ORACLE_STALE = 1 << 5; // on-chain oracle older than heartbeat
    uint32 public constant FLAG_RISK_LIMIT = 1 << 6; // size / exposure / daily-loss / cooldown
    uint32 public constant FLAG_AI_SKIP = 1 << 7; // AI reviewed and declined

    address public owner;
    address public agent;
    bool public paused;

    bytes32 public policyHash; // hash of the active risk policy (limits, thresholds)
    bytes32 public head; // hash-chain head over all decisions
    uint256 public count;

    event Decision(
        uint256 indexed id,
        bytes32 indexed market,
        uint8 action,
        uint32 flags,
        int256 amountIn, // signed base-unit amount (0 for refuse/hold)
        uint256 refPriceE8, // reference price, 8 decimals
        uint256 poolPriceE8, // pool spot price, 8 decimals
        bytes32 evidenceHash,
        bytes32 newHead
    );
    event PolicyUpdated(bytes32 policyHash);
    event AgentUpdated(address agent);
    event Paused(bool paused);
    event OwnershipTransferred(address owner);

    error NotOwner();
    error NotAgent();
    error IsPaused();
    error BadAction();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(address _agent, bytes32 _policyHash) {
        owner = msg.sender;
        agent = _agent;
        policyHash = _policyHash;
        emit OwnershipTransferred(msg.sender);
        emit AgentUpdated(_agent);
        emit PolicyUpdated(_policyHash);
    }

    /// @notice Record one decision. Only the configured agent may write.
    function log(
        bytes32 market,
        uint8 action,
        uint32 flags,
        int256 amountIn,
        uint256 refPriceE8,
        uint256 poolPriceE8,
        bytes32 evidenceHash
    ) external returns (uint256 id) {
        if (msg.sender != agent) revert NotAgent();
        if (paused) revert IsPaused();
        if (action > ACTION_STOP) revert BadAction();

        id = count++;
        head = keccak256(
            abi.encode(head, id, market, action, flags, amountIn, refPriceE8, poolPriceE8, evidenceHash, policyHash)
        );
        emit Decision(id, market, action, flags, amountIn, refPriceE8, poolPriceE8, evidenceHash, head);
    }

    // ---- Owner controls (the human stays in charge) ----
    function setPolicy(bytes32 _policyHash) external onlyOwner {
        policyHash = _policyHash;
        emit PolicyUpdated(_policyHash);
    }

    function setAgent(address _agent) external onlyOwner {
        agent = _agent;
        emit AgentUpdated(_agent);
    }

    function setPaused(bool _paused) external onlyOwner {
        paused = _paused;
        emit Paused(_paused);
    }

    function transferOwnership(address _owner) external onlyOwner {
        owner = _owner;
        emit OwnershipTransferred(_owner);
    }
}
