// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Fixed-supply FORGE token for ClipRescue holder access.
contract ForgeToken is ERC20 {
    error EmptySupply();

    /// @param treasury Receives the entire supply at deployment.
    /// @param initialSupply Supply in base units. One FORGE equals 10^18 base units.
    constructor(address treasury, uint256 initialSupply) ERC20("FORGE", "FORGE") {
        if (initialSupply == 0) revert EmptySupply();
        _mint(treasury, initialSupply);
    }
}
