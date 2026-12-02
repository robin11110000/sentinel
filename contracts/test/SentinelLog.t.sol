// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SentinelLog} from "../src/SentinelLog.sol";

/// Minimal dependency-free test harness (no forge-std): a failing require fails the test.
contract Caller {
    function tryLog(SentinelLog l) external returns (bool ok) {
        try l.log(bytes32("WHSK/USDT"), 1, 0, 1, 1, 1, bytes32(0)) {
            ok = true;
        } catch {
            ok = false;
        }
    }

    function trySetAgent(SentinelLog l) external returns (bool ok) {
        try l.setAgent(address(this)) {
            ok = true;
        } catch {
            ok = false;
        }
    }
}

contract SentinelLogTest {
    SentinelLog l;
    bytes32 constant MKT = bytes32("WHSK/USDT");
    bytes32 constant POLICY = keccak256("policy-v1");

    function setUp() public {
        l = new SentinelLog(address(this), POLICY);
    }

    function test_InitialState() public view {
        require(l.owner() == address(this), "owner");
        require(l.agent() == address(this), "agent");
        require(l.policyHash() == POLICY, "policy");
        require(l.count() == 0 && l.head() == bytes32(0), "empty");
    }

    function test_LogExtendsHashChain() public {
        uint32 flags = l.FLAG_TWAP_DEVIATION() | l.FLAG_LARGE_SWAP();
        uint256 id0 = l.log(MKT, l.ACTION_REFUSE(), flags, 0, 8_069_000, 7_600_000, keccak256("ev0"));
        bytes32 h0 = keccak256(
            abi.encode(bytes32(0), uint256(0), MKT, uint8(0), flags, int256(0), uint256(8_069_000), uint256(7_600_000), keccak256("ev0"), POLICY)
        );
        require(id0 == 0 && l.head() == h0, "first entry");

        uint256 id1 = l.log(MKT, l.ACTION_BUY(), 0, 1e18, 8_069_000, 8_050_000, keccak256("ev1"));
        bytes32 h1 = keccak256(
            abi.encode(h0, uint256(1), MKT, uint8(1), uint32(0), int256(1e18), uint256(8_069_000), uint256(8_050_000), keccak256("ev1"), POLICY)
        );
        require(id1 == 1 && l.head() == h1 && l.count() == 2, "chained entry");
    }

    function test_DifferentEvidenceGivesDifferentHead() public {
        SentinelLog a = new SentinelLog(address(this), POLICY);
        SentinelLog b = new SentinelLog(address(this), POLICY);
        a.log(MKT, 0, 1, 0, 1, 1, keccak256("real"));
        b.log(MKT, 0, 1, 0, 1, 1, keccak256("tampered"));
        require(a.head() != b.head(), "tamper must change head");
    }

    function test_OnlyAgentCanLog() public {
        Caller stranger = new Caller();
        require(!stranger.tryLog(l), "stranger must not log");
    }

    function test_OnlyOwnerCanChangeAgent() public {
        Caller stranger = new Caller();
        require(!stranger.trySetAgent(l), "stranger must not set agent");
        l.setAgent(address(stranger));
        require(l.agent() == address(stranger), "owner sets agent");
        require(stranger.tryLog(l), "new agent can log");
    }

    function test_PauseBlocksLogging() public {
        l.setPaused(true);
        bool ok;
        try l.log(MKT, 1, 0, 1, 1, 1, bytes32(0)) {
            ok = true;
        } catch {
            ok = false;
        }
        require(!ok, "paused must block");
        l.setPaused(false);
        l.log(MKT, 1, 0, 1, 1, 1, bytes32(0));
        require(l.count() == 1, "unpaused logs");
    }

    function test_RejectsUnknownAction() public {
        bool ok;
        try l.log(MKT, 5, 0, 0, 1, 1, bytes32(0)) {
            ok = true;
        } catch {
            ok = false;
        }
        require(!ok, "action 5 must revert");
    }

    function test_PolicyChangeAffectsChain() public {
        l.log(MKT, 3, 0, 0, 1, 1, bytes32(0));
        bytes32 before = l.head();
        l.setPolicy(keccak256("policy-v2"));
        l.log(MKT, 3, 0, 0, 1, 1, bytes32(0));
        require(l.head() != before && l.policyHash() == keccak256("policy-v2"), "policy bound into chain");
    }
}
