// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {ForgeToken} from "../contracts/ForgeToken.sol";

contract ForgeTokenTest {
    uint256 private constant SUPPLY = 1_000 ether;
    address private constant RECIPIENT = address(0xBEEF);
    ForgeToken private token;

    function setUp() public {
        token = new ForgeToken(address(this), SUPPLY);
    }

    function testMetadataAndInitialTreasuryBalance() public view {
        require(keccak256(bytes(token.name())) == keccak256(bytes("FORGE")), "wrong name");
        require(keccak256(bytes(token.symbol())) == keccak256(bytes("FORGE")), "wrong symbol");
        require(token.decimals() == 18, "wrong decimals");
        require(token.balanceOf(address(this)) == SUPPLY, "wrong treasury balance");
        require(token.totalSupply() == SUPPLY, "wrong total supply");
    }

    function testTransferUpdatesHolderBalanceWithoutChangingSupply() public {
        require(token.transfer(RECIPIENT, 20 ether), "transfer failed");
        require(token.balanceOf(RECIPIENT) == 20 ether, "wrong holder balance");
        require(token.balanceOf(address(this)) == 980 ether, "wrong remaining balance");
        require(token.totalSupply() == SUPPLY, "supply changed");
    }

    function testRejectsZeroTreasury() public {
        try new ForgeToken(address(0), SUPPLY) {
            revert("zero treasury accepted");
        } catch (bytes memory reason) {
            bytes memory expected = abi.encodeWithSelector(IERC20Errors.ERC20InvalidReceiver.selector, address(0));
            require(keccak256(reason) == keccak256(expected), "wrong error");
        }
    }

    function testRejectsZeroSupply() public {
        try new ForgeToken(RECIPIENT, 0) {
            revert("zero supply accepted");
        } catch (bytes memory reason) {
            bytes memory expected = abi.encodeWithSelector(ForgeToken.EmptySupply.selector);
            require(keccak256(reason) == keccak256(expected), "wrong error");
        }
    }
}
