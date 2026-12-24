        #include <p16f627a.inc>
        __CONFIG 0x3F38
        org 0

        movlw   0x07
        movwf   CMCON         ; RA0 through RA3 are digital
        movlw   0x02
        movwf   PORTB
        banksel TRISB
        movlw   b'10111101'   ; RB6 and RB1 drive, other bits read
        movwf   TRISB
        banksel PORTB
        sleep                 ; Try changing the PORTB value to 0x42
        goto    $-1
        end
