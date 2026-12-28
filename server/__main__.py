"""Select a device before constructing either the display or its engine."""
import argparse
import os

if __name__ == "__main__":
    parser = argparse.ArgumentParser(add_help=False, allow_abbrev=False)
    parser.add_argument("--device")
    args, _ = parser.parse_known_args()
    if args.device:
        os.environ["LED_DEVICE"] = args.device
    else:
        os.environ.pop("LED_DEVICE", None)
    from server.app import main
    main()
