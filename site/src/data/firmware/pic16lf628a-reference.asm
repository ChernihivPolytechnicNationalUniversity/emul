        #include <p16f628a.inc>
        __CONFIG 0x3F38
        org 0

        movlw   0x07
        movwf   CMCON           ; Comparators off
        banksel TRISA
        bsf     TRISA,2         ; Leave the digital output driver off
        movlw   0xE8            ; VREN, VROE, low range, tap 8
        movwf   VRCON
        banksel PORTA
hold    goto    hold
        end
